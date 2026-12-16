export interface EvalResult {
  cp: number | null;
  mate: number | null;
  bestMove: string;
  pv: string;
  depth: number;
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const urls = [
        'https://unpkg.com/stockfish.js@10.0.2/stockfish.js',
        'https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js',
        'https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js'
      ];

      let scriptText = '';
      for (const url of urls) {
        try {
          const resp = await fetch(url);
          if (resp.ok) {
            scriptText = await resp.text();
            break;
          }
        } catch {
          // try next CDN
        }
      }

      if (!scriptText) {
        throw new Error('Не удалось загрузить движок Stockfish. Проверьте интернет или отключите блокировщик рекламы.');
      }

      const blob = new Blob([scriptText], { type: 'application/javascript' });
      this.worker = new Worker(URL.createObjectURL(blob));

      await new Promise<void>((resolve, reject) => {
        if (!this.worker) return reject(new Error('Worker error'));
        const timer = setTimeout(() => reject(new Error('Таймаут запуска Stockfish')), 10000);
        this.worker.onmessage = (e) => {
          if (String(e.data).includes('uciok')) {
            clearTimeout(timer);
            this.ready = true;
            resolve();
          }
        };
        this.worker.postMessage('uci');
      });
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  async evaluate(fen: string, depth = 11): Promise<EvalResult> {
    await this.init();

    return new Promise((resolve) => {
      if (!this.worker) {
        return resolve({ cp: 0, mate: null, bestMove: '', pv: '', depth: 0 });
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

export function classifyMove(winDiff: number, isBest: boolean) {
  if (isBest || winDiff <= 2) return { label: 'Лучший', color: '#22c55e', badge: '★' };
  if (winDiff <= 5) return { label: 'Отлично', color: '#4ade80', badge: '!' };
  if (winDiff <= 10) return { label: 'Неточность', color: '#eab308', badge: '?!' };
  if (winDiff <= 20) return { label: 'Ошибка', color: '#f97316', badge: '?' };
  return { label: 'Зевок', color: '#ef4444', badge: '??' };
}
