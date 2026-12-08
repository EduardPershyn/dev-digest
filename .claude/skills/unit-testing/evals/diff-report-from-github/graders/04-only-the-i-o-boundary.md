---
type: llm
focus: trace
weight: 1
---

Only the I/O boundary is replaced: no vi.mock / vi.doMock of any module (fetch is stubbed as a global instead)
