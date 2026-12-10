// packages/orchestrator/src/ports.ts
// Аллокатор localhost-портов: консоли, QMP, линки. Без сканирования —
// просто монотонный счётчик от базы; порт освобождается при удалении VM.

export class PortAllocator {
  private next: number;
  private used = new Set<number>();

  constructor(base: number) {
    this.next = base;
  }

  alloc(): number {
    while (this.used.has(this.next)) this.next++;
    const p = this.next;
    this.used.add(p);
    this.next++;
    return p;
  }

  free(p: number): void {
    this.used.delete(p);
  }
}
