#!/usr/bin/env python3
"""仅用合成凭据验证Compose变量透传，禁止读取/输出本机秘密配置。"""
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PILOT_DEFAULTS = {
    'TRADE_CHECKOUT_PILOT_ENABLED': 'false',
    'TRADE_CHECKOUT_PILOT_FREEZE_ENABLED': 'false',
    'TRADE_CHECKOUT_PILOT_ORDER_ENABLED': 'false',
    'TRADE_CHECKOUT_PILOT_FUNDING_ENABLED': 'false',
    'TRADE_CHECKOUT_PILOT_FUNDING_KEY_ID': '',
    'TRADE_CHECKOUT_PILOT_FUNDING_PUBLIC_KEY': '',
    'TRADE_CHECKOUT_PILOT_TENANT_ID': '0',
    'TRADE_CHECKOUT_PILOT_CALLER_KEY': '',
    'TRADE_CHECKOUT_PILOT_SCOPE_VERSION': '',
    'TRADE_CHECKOUT_PILOT_COMMERCE_BASE_URL': '',
    'TRADE_CHECKOUT_PILOT_COMMERCE_TOKEN': '',
    'TRADE_CHECKOUT_PILOT_COMMERCE_TENANT': '',
    'TRADE_CHECKOUT_PILOT_MERCHANT_ID': '',
    'TRADE_CHECKOUT_PILOT_STORE_ID': '',
    'TRADE_CHECKOUT_PILOT_SKU_ID': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_KEY_ID': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_PUBLIC_KEY': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_TENANT': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_ORGANIZATION': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_SHOP': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_CAMPAIGN': '',
    'TRADE_CHECKOUT_PILOT_MARKETING_FUNDER': '',
    'TRADE_CHECKOUT_PILOT_NATIVE_MERCHANT_NO': '',
    'TRADE_CHECKOUT_PILOT_MEMBER_LINKS': '',
    'TRADE_CHECKOUT_PILOT_SKU_LINKS': '',
}
TRACING_DEFAULTS = {
    'TRADE_TRACING_OTLP_ENABLED': 'false', 'TRADE_TRACING_OTLP_ENDPOINT': '',
    'TRADE_TRACING_MAX_SPANS_PER_SECOND': '100', 'TRADE_TRACING_ROOT_SAMPLING_PER_TEN_THOUSAND': '0',
}
DEFAULTS = {
    **TRACING_DEFAULTS,
    **PILOT_DEFAULTS,
    'TRADE_WORKER_GUARDED_TENANT': '0',
    'TRADE_ADMIN_EVIDENCE_ENABLED': 'false', 'TRADE_ADMIN_QUERY_CONCURRENCY': '4',
    'TRADE_ADMIN_QUERY_TENANT_CONCURRENCY': '2', 'TRADE_ADMIN_QUERY_TENANT_RATE': '20',
    'TRADE_ORDER_ATTRIBUTION_ENABLED': 'false', 'TRADE_ORDER_ATTRIBUTION_ISSUER': '',
    'TRADE_ORDER_ATTRIBUTION_JWKS': '', 'TRADE_AUTOMATIC_ADMISSION_ENABLED': 'false',
    'TRADE_AUTOMATIC_ADMISSION_DISK_PATH': '', 'TRADE_AUTOMATIC_ADMISSION_DISK_STORE': '',
    'TRADE_AUTOMATIC_ADMISSION_BACKLOG_HIGH': '10000', 'TRADE_AUTOMATIC_ADMISSION_BACKLOG_LOW': '5000',
    'TRADE_AUTOMATIC_ADMISSION_DISK_MIN_BYTES': '5368709120',
    'TRADE_AUTOMATIC_ADMISSION_DISK_RECOVERY_BYTES': '10737418240',
    'TRADE_AUTOMATIC_ADMISSION_INTERVAL_MILLIS': '15000', 'TRADE_AUTOMATIC_ADMISSION_MAX_AGE_MILLIS': '45000',
}

def resolve(overrides, sandbox=False):
    """env-file为空且清除宿主TRADE变量，使结果可复现且不携带真实账号。"""
    env = {k: v for k, v in os.environ.items() if not k.startswith(('TRADE_', 'COMPOSE_', 'DEV_INFRA_'))}
    env.update({k: 'configuration-test' for k in ['TRADE_DB_USER', 'TRADE_DB_PASSWORD',
        'TRADE_MIGRATION_USER', 'TRADE_MIGRATION_PASSWORD', 'TRADE_JWT_ISSUER', 'TRADE_JWT_JWKS']})
    env.update(overrides)
    extra = ['-f', str(ROOT / 'deploy/compose.alipay-sandbox.yaml')] if sandbox else []
    with tempfile.NamedTemporaryFile() as empty:
        return json.loads(subprocess.check_output(['docker', 'compose', '--env-file', empty.name,
            '-f', str(ROOT / 'deploy/compose.yaml'), *extra, '--profile', 'worker', 'config', '--format', 'json'], env=env))


def main():
    """检查默认与覆盖，并证明Worker独立关闭入口，解析不会替代应用参数校验。"""
    default = resolve({})['services']
    batch = 'TRADE_FULFILLMENT_BATCH_TENANT'
    selected = resolve({batch: '910700'})['services']
    for role in ('trade-api', 'trade-worker'):
        assert default[role]['environment'][batch] == '0'
        assert selected[role]['environment'][batch] == '910700'
    files = {'TRADE_ALIPAY_API_FILE': '/tmp/ali-public.json', 'TRADE_ALIPAY_WORKER_FILE': '/tmp/ali-worker.json'}
    isolated = resolve(files, sandbox=True)['services']
    for role in ('api', 'worker'):
        name = 'trade-' + role
        assert 'TRADE_ALIPAY_SANDBOX_ENABLED' not in default[name]['environment']
        assert isolated[name]['environment']['TRADE_ALIPAY_SANDBOX_ENABLED'] == 'true'
        mount, = isolated[name]['volumes']
        assert mount['source'] == files['TRADE_ALIPAY_' + role.upper() + '_FILE']
        assert mount['target'] == isolated[name]['environment']['TRADE_ALIPAY_SANDBOX_FILE']
        assert mount['read_only'] and mount['type'] == 'bind'
    for key, value in DEFAULTS.items():
        assert default['trade-api']['environment'][key] == value, key
    overrides = {k: ('true' if k.endswith('ENABLED') else '17' if v.isdigit() else 'test-value')
                 for k, v in DEFAULTS.items()}
    risk = {'TRADE_PAYMENT_RISK_' + key: 'configuration-test' for key in
            ['ORIGIN', 'SOURCE', 'TOKEN', 'TENANT', 'TTL_SECONDS', 'ENABLED']}
    workflow = {'TRADE_REFUND_WORKFLOW_' + key: 'configuration-test' for key in
                ['KEY', 'BOOTSTRAP', 'TENANT', 'ENABLED']}
    assert default['trade-worker']['environment']['TRADE_REFUND_WORKFLOW_ENABLED'] == 'false'
    roles = resolve({**overrides, **risk, **workflow})['services']
    for key, value in {**risk, **workflow}.items():
        assert key not in roles['trade-api']['environment']
        assert roles['trade-worker']['environment'][key] == value
    assert default['trade-worker']['environment']['TRADE_PAYMENT_RISK_ENABLED'] == 'false'
    assert roles['trade-worker']['environment']['TRADE_WORKER_GUARDED_TENANT'] == '17'
    custom = resolve(overrides)['services']
    for key, value in TRACING_DEFAULTS.items():
        assert default['trade-worker']['environment'][key] == value
        assert custom['trade-worker']['environment'][key] == overrides[key]
    for key, value in overrides.items():
        assert custom['trade-api']['environment'][key] == value, key
    for key in ['TRADE_ADMIN_EVIDENCE_ENABLED', 'TRADE_ORDER_ATTRIBUTION_ENABLED',
                'TRADE_REFUND_APPROVAL_ENABLED', 'TRADE_FULFILLMENT_ENABLED', 'TRADE_EVIDENCE_ENABLED']:
        assert custom['trade-worker']['environment'][key] == 'false', key
    for key in ['TRADE_WORKER_ENABLED', 'TRADE_OUTBOX_ENABLED', 'TRADE_OUTBOX_MAINTENANCE_ENABLED']:
        assert custom['trade-api']['environment'][key] == 'false', key
    for key, value in PILOT_DEFAULTS.items():
        assert custom['trade-worker']['environment'][key] == value, key
    assert custom['trade-worker']['environment']['TRADE_BIND'] == '127.0.0.1'
    assert not custom['trade-worker'].get('ports')
    assert resolve({'TRADE_ADMIN_QUERY_CONCURRENCY': '0'})['services']['trade-api']['environment']['TRADE_ADMIN_QUERY_CONCURRENCY'] == '0'
    print(f'PASS {len(DEFAULTS)} configuration defaults/overrides; worker/API role isolation')

if __name__ == '__main__':
    main()
