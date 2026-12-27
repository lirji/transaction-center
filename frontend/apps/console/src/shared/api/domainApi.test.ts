import { expect, it } from 'vitest'
import { api } from './client'
import * as schemas from './schemas'

// 聚合入口使用对象展开，同名请求会静默覆盖旧实现。逐个检查引用，避免只验证最后注册的域。
it('每个领域请求都通过原入口暴露，且没有重名覆盖', () => {
  const modules = import.meta.glob<Record<string, unknown>>(['./*.ts', '!./*.test.ts', '!./client.ts'], { eager: true })
  const owners = new Map<string, string>()
  for (const [file, exports] of Object.entries(modules)) {
    for (const [name, value] of Object.entries(exports)) {
      if (!name.endsWith('Api') || !value || typeof value !== 'object') continue
      for (const [method, handler] of Object.entries(value)) {
        expect(owners.get(method), file + ' ' + method).toBeUndefined()
        owners.set(method, file)
        expect(api[method as keyof typeof api], method).toBe(handler)
      }
    }
  }
  expect([...owners.keys()].sort()).toEqual(Object.keys(api).sort())
})

it('原校验入口复用各领域的运行时契约', () => {
  const domains = import.meta.glob<Record<string, unknown>>('./*Schemas.ts', { eager: true })
  expect(Object.keys(domains).length).toBeGreaterThan(0)
  for (const [file, exports] of Object.entries(domains)) {
    for (const [key, schema] of Object.entries(exports)) {
      expect(schemas[key as keyof typeof schemas], file + ' ' + key).toBe(schema)
    }
  }
})
