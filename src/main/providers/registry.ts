import type { ProviderBase } from './types';

/** 연동 방식(직접 모델 / Agent Runtime)과 공급사 조합별로 독립 등록한다. */
export class ProviderRegistry {
  private readonly items = new Map<string, ProviderBase>();

  register(p: ProviderBase): void {
    const key = `${p.id}/${p.mode}`;
    if (this.items.has(key)) throw new Error(`이미 등록된 Provider: ${key}`);
    this.items.set(key, p);
  }

  get<T extends ProviderBase>(id: ProviderBase['id'], mode: ProviderBase['mode']): T {
    const p = this.items.get(`${id}/${mode}`);
    if (!p) throw new Error(`등록되지 않은 Provider: ${id}/${mode}`);
    return p as T;
  }

  list(): ProviderBase[] {
    return [...this.items.values()];
  }
}
