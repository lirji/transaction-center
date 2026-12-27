import { URL } from 'node:url'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'

const read = (name: string) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const theme = read('src/styles.css')
const workspace = read('src/console-workspaces.css')

function inlineOverrides(code: string) {
  const source = ts.createSourceFile('component.tsx', code, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  function visit(node: ts.Node) {
    if (ts.isJsxAttribute(node) && ['style', 'width', 'height'].includes(node.name.getText(source))) {
      found.push(node.getText(source))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

it('登记的默认令牌与入口主题一致，工作区和登录页不引用未知变量', () => {
  const documented = Object.fromEntries([...read('DESIGN.md').matchAll(/^\|(--[a-z][\w-]*)\|([^|]+)\|$/gm)]
    .map(([, key, value]) => [key, value]))
  const root = theme.match(/:root\s*\{([^}]+)\}/)?.[1] ?? ''
  const defaults = Object.fromEntries([...root.matchAll(/(--[a-z][\w-]*):\s*([^;]+);/g)]
    .map(([, key, value]) => [key, value]))
  expect(defaults).toEqual(documented)
  expect(defaults['--font-size-body']).toBe('14px')
  expect(read('src/main.tsx')).toContain("import './styles.css'")
  expect(read('src/main.tsx')).not.toContain('console-workspaces.css')
  expect(read('src/app/consoleEntry.ts')).toContain("import '../console-workspaces.css'")
  for (const css of [workspace, read('src/features/auth/login.css')]) {
    const names = new Set([...Object.keys(defaults), ...Array.from(css.matchAll(/(--[a-z][\w-]*):/g), m => m[1])])
    const missing = Array.from(css.matchAll(/var\((--[a-z][\w-]*)/g), m => m[1]).filter(key => !names.has(key))
    expect(missing).toEqual([])
  }
})

it('订单分区和共享行组件复用公共样式', () => {
  expect(inlineOverrides('<div className="summary-fields" />')).toEqual([])
  expect(inlineOverrides('<div style={{ padding: 11 }} width="40" />')).toHaveLength(2)
  for (const file of ['orders/OrderDetailPage', 'orders/OrderRelatedRecords', 'payments/PaymentRows', 'receipts/ReceiptRows']) {
    expect(inlineOverrides(read('src/features/' + file + '.tsx')), file).toEqual([])
  }
})
