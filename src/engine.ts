export interface EvalResult {
  cp: number | null;
  mate: number | null;
  bestMove: string;
  pv: string;
  depth: number;
  source?: 'cloud' | 'local';
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      // Пробуем загрузить свежий однопоточный Stockfish 18 WASM (NNUE), при сбое - классический fallback
      const candidates = [
        {
          js: 'https://cdn.jsdelivr.net/npm/@icarus2/stockfish-18-single@1.0.0/stockfish-18-single.min.js',
          wasm: 'https://cdn.jsdelivr.net/npm/@icarus2/stockfish-18-single@1.0.0/stockfish-18-single.wasm',
        },
        {
          js: 'https://unpkg.com/stockfish.js@10.0.2/stockfish.js',
          wasm: '',
        },
      ];

      for (const cand of candidates) {
        try {
          const resp = await fetch(cand.js);
          if (!resp.ok) continue;
          let scriptText = await resp.text();

          if (cand.wasm) {
            scriptText = scriptText.replace(
              /stockfish-18-single\.wasm/g,
              cand.wasm
            );
          }

          const blob = new Blob([scriptText], { type: 'application/javascript' });
          const w = new Worker(URL.createObjectURL(blob));

          const ok = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => {
              w.terminate();
              resolve(false);
            }, 8000);

            w.onerror = () => {
              clearTimeout(timer);
              w.terminate();
              resolve(false);
            };

            w.onmessage = (e) => {
              if (String(e.data).includes('uciok')) {
                clearTimeout(timer);
                resolve(true);
              }
            };
            w.postMessage('uci');
          });

          if (ok) {
            this.worker = w;
            this.ready = true;
            return;
          }
        } catch {
          // try next engine
        }
      }

      throw new Error('Не удалось запустить ни один движок Stockfish. Проверьте интернет.');
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  async checkLichessCloud(fen: string): Promise<EvalResult | null> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1400);
      const url = `https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=1`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);

      if (!resp.ok) return null;
      const data = await resp.json();
      const firstPv = data?.pvs?.[0];
      if (!firstPv || !firstPv.moves) return null;

      const bestMove = firstPv.moves.split(' ')[0] || '';
      return {
        cp: typeof firstPv.cp === 'number' ? firstPv.cp : null,
        mate: typeof firstPv.mate === 'number' ? firstPv.mate : null,
        bestMove,
        pv: firstPv.moves,
        depth: data.depth || 30,
        source: 'cloud',
      };
    } catch {
      return null;
    }
  }

  async evaluate(fen: string, depth = 13, useCloud = true): Promise<EvalResult> {
    if (useCloud) {
      const cloudRes = await this.checkLichessCloud(fen);
      if (cloudRes) return cloudRes;
    }

    await this.init();

    return new Promise((resolve) => {
      if (!this.worker) {
        return resolve({ cp: 0, mate: null, bestMove: '', pv: '', depth: 0, source: 'local' });
      }

      let lastCp: number | null = 0;
      let lastMate: number | null = null;
      let lastPv = '';
      let currentDepth = 0;
      const turn = fen.split(' ')[1];
      const mult = turn === 'w' ? 1 : -1;

      const finish = (bestMove: string) => {
        clearTimeout(timeout);
        resolve({
          cp: lastCp,
          mate: lastMate,
          bestMove,
          pv: lastPv,
          depth: currentDepth || depth,
          source: 'local',
        });
      };

      const timeout = setTimeout(() => {
        this.worker?.postMessage('stop');
        finish(lastPv.split(' ')[0] || '');
      }, 3500);

      this.worker.onmessage = (e) => {
        const line = String(e.data);
        if (line.startsWith('info depth')) {
          const dMatch = line.match(/depth (\d+)/);
          if (dMatch) currentDepth = parseInt(dMatch[1], 10);

          const cpMatch = line.match(/score cp (-?\d+)/);
          const mateMatch = line.match(/score mate (-?\d+)/);
          const pvMatch = line.match(/ pv (.+)/);

          if (cpMatch) {
            lastCp = parseInt(cpMatch[1], 10) * mult;
            lastMate = null;
          } else if (mateMatch) {
            lastMate = parseInt(mateMatch[1], 10) * mult;
            lastCp = null;
          }
          if (pvMatch) lastPv = pvMatch[1];
        } else if (line.startsWith('bestmove')) {
          const bestMove = line.split(' ')[1] || '';
          finish(bestMove);
        }
      };

      this.worker.postMessage('stop');
      this.worker.postMessage(`position fen ${fen}`);
      this.worker.postMessage(`go depth ${depth}`);
    });
  }
}

export function cpToWinPercent(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 100 : 0;
  if (cp === null) return 50;
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function classifyMove(
  winDiff: number,
  isBest: boolean,
  isCloudBook: boolean,
  isSacrificeBrilliant: boolean
) {
  if (isCloudBook && winDiff <= 3) {
    return { label: 'Книга', color: '#a88b5c', badge: '📖' };
  }
  if (isSacrificeBrilliant) {
    return { label: 'Бриллиант', color: '#06b6d4', badge: '!!' };
  }
  if (isBest || winDiff <= 2) {
    return { label: 'Лучший', color: '#22c55e', badge: '★' };
  }
  if (winDiff <= 5) {
    return { label: 'Отлично', color: '#4ade80', badge: '!' };
  }
  if (winDiff <= 10) {
    return { label: 'Неточность', color: '#eab308', badge: '?!' };
  }
  if (winDiff <= 20) {
    return { label: 'Ошибка', color: '#f97316', badge: '?' };
  }
  return { label: 'Зевок', color: '#ef4444', badge: '??' };
}
