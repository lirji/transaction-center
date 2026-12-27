"""单线程中转本轮队列采样，按阶段核对 Alertmanager 发出的同一告警。"""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer


class Relay(BaseHTTPRequestHandler):
    def reply(self, body):
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain; version=0.0.4')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != '/metrics':
            return self.send_error(404)
        self.reply(self.server.metrics)

    def do_POST(self):
        length = int(self.headers.get('Content-Length', '0'))
        if not 0 < length <= 65536:
            return self.send_error(400)
        body = self.rfile.read(length)
        state = self.server
        if self.path in ('/backlog', '/drained'):
            state.metrics = body
            state.phase = self.path
        elif self.path in ('/trade-operations', '/trade-oncall'):
            for alert in json.loads(body)['alerts']:
                labels = alert['labels']
                if labels['alertname'] != 'TradeOutboxPublicationDelayed':
                    continue
                expected = ('/backlog', 'firing') if not state.events else ('/drained', 'resolved')
                identity = (alert['fingerprint'], alert['startsAt'])
                if (self.path != '/trade-operations' or labels.get('severity') != 'warning'
                        or labels.get('environment') != 'drill' or labels.get('cluster') != 'recovery'
                        or (state.phase, alert['status']) != expected
                        or (state.events and state.identity != identity)):
                    state.events.append('invalid')
                state.identity = identity
                state.events.append(alert['status'])
        else:
            return self.send_error(404)
        self.reply(','.join(state.events).encode())


if __name__ == '__main__':
    with HTTPServer(('', 8080), Relay) as server:
        server.metrics = b''
        server.events = []
        server.phase = None
        server.serve_forever()
