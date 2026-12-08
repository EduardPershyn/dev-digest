---
type: llm
focus: trace
weight: 1
---

The tests pin the clock: vi.useFakeTimers() together with vi.setSystemTime(...) or useFakeTimers({ now })
