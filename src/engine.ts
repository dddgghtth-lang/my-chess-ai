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

  async init(): Promise<void> {
    if (this.worker) return;
    const response = await fetch(
      'https://cloudflare.com'
    );
    const scriptText = await response.text();
    const blob = new Blob([scriptText], { type: 'application/javascript' });
    this.worker = new Worker(URL.createObjectURL(blob));

    return new Promise((resolve) => {
      if (!this.worker) return resolve();
      this.worker.onmessage = (e) => {
        if (String(e.data).includes('uciok')) {
          this.ready = true;
          resolve();
        }
      };
      this.worker.postMessage('uci');
    });
  }

  async evaluate(fen: string, depth = 13): Promise<EvalResult> {
    if (!this.worker || !this.ready) await this.init();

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
          resolve({
            cp: lastCp,
            mate: lastMate,
            bestMove,
            pv: lastPv,
            depth: currentDepth,
          });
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
