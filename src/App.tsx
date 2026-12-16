import React, { useState, useEffect, useRef } from 'react';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import {
  ChevronLeft,
  ChevronRight,
  RotateCw,
  Upload,
  Sparkles,
  Key,
  Play,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  StockfishEngine,
  EvalResult,
  cpToWinPercent,
  classifyMove,
} from './engine';

interface MoveAnalysis {
  san: string;
  fen: string;
  evalAfter: EvalResult;
  bestMoveBefore: string;
  label: string;
  color: string;
  badge: string;
  accuracy: number;
  winPercentAfter: number;
}

const SAMPLE_PGN = `[Event "Live Chess"]
[White "Player1"]
[Black "Player2"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. Qb3 Nce7 11. O-O O-O 12. Rfe1 c6 13. a4 Qb6 14. Qa3 Be6 15. a5 Qc7 16. Ne4 Rad8 17. Nc5 Bc8 18. Qb3 Nf4 19. Re4 Neg6 20. Rae1 Qxa5 21. Nxb7 Bxb7 22. Qxb7 Qh5 23. Qxc6 Qg4 24. Bf1 Nh3+ 25. Kh1 Nxf2+ 26. Kg1 Nh3+ 27. Kh1 Qg1+ 28. Nxg1 Nf2# 0-1`;

function playChessSound(type: 'move' | 'capture' | 'check' | 'blunder') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (type === 'move') {
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.06);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.06);
    } else if (type === 'capture') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(90, now + 0.09);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.09);
    } else if (type === 'check') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(580, now);
      osc.frequency.setValueAtTime(740, now + 0.07);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (type === 'blunder') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.linearRampToValueAtTime(95, now + 0.22);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    }
  } catch {
    // ignore audio block
  }
}

function getMaterialBalance(fen: string) {
  const boardPart = fen.split(' ')[0];
  const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  let white = 0;
  let black = 0;
  for (const ch of boardPart) {
    const lower = ch.toLowerCase();
    if (values[lower]) {
      if (ch === lower) black += values[lower];
      else white += values[lower];
    }
  }
  return white - black;
}

export default function App() {
  const [pgnInput, setPgnInput] = useState(SAMPLE_PGN);
  const [showImport, setShowImport] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [apiKey, setApiKey] = useState(
    () => localStorage.getItem('gemini_api_key') || ''
  );

  const [positions, setPositions] = useState<string[]>([new Chess().fen()]);
  const [movesData, setMovesData] = useState<MoveAnalysis[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [analyzing, setAnalyzing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [progress, setProgress] = useState(0);

  const [chatInput, setChatInput] = useState('');
  const [chatAnswer, setChatAnswer] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  const engineRef = useRef<StockfishEngine | null>(null);
  const movesScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    engineRef.current = new StockfishEngine();
    loadPgn(SAMPLE_PGN);
  }, []);

  useEffect(() => {
    const activeBtn = movesScrollRef.current?.querySelector('[data-active="true"]');
    activeBtn?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [currentIdx]);

  const goToMove = (idx: number) => {
    const clamped = Math.max(0, Math.min(positions.length - 1, idx));
    setCurrentIdx(clamped);
    setChatAnswer('');
    if (soundOn && clamped > 0) {
      const mv = movesData[clamped - 1];
      if (mv?.label === 'Зевок') playChessSound('blunder');
      else if (mv?.san.includes('+') || mv?.san.includes('#')) playChessSound('check');
      else if (mv?.san.includes('x')) playChessSound('capture');
      else playChessSound('move');
    }
  };

  const saveKey = (val: string) => {
    setApiKey(val.trim());
    localStorage.setItem('gemini_api_key', val.trim());
    setShowKeyModal(false);
  };

  const loadPgn = (rawPgn: string) => {
    try {
      const game = new Chess();
      game.loadPgn(rawPgn);
      const history = game.history({ verbose: true });
      const replay = new Chess();
      const fens = [replay.fen()];
      const initialMoves: MoveAnalysis[] = [];

      for (const m of history) {
        replay.move(m);
        fens.push(replay.fen());
        initialMoves.push({
          san: m.san,
          fen: replay.fen(),
          evalAfter: { cp: 0, mate: null, bestMove: '', pv: '', depth: 0 },
          bestMoveBefore: '',
          label: '...',
          color: '#64748b',
          badge: '',
          accuracy: 100,
          winPercentAfter: 50,
        });
      }

      setPositions(fens);
      setMovesData(initialMoves);
      setCurrentIdx(0);
      setShowImport(false);
      setChatAnswer('');
      setStatusText('');
    } catch {
      alert('Не удалось прочитать PGN. Проверьте, что скопирован весь текст партии.');
    }
  };

  const runFullAnalysis = async () => {
    if (!engineRef.current || positions.length < 2) return;
    setAnalyzing(true);
    setProgress(0);
    setStatusText('Запуск Stockfish 18 NNUE...');

    try {
      const evals: EvalResult[] = [];

      for (let i = 0; i < positions.length; i++) {
        setStatusText(`Анализ ${i}/${positions.length - 1}`);
        // Первые 14 полуходов берем мгновенно из облака Lichess (глубина 30+), дальше считает локальный движок
        const res = await engineRef.current.evaluate(positions[i], 13, i <= 14);
        evals.push(res);
        setProgress(Math.round(((i + 1) / positions.length) * 100));
      }

      const updated = movesData.map((m, i) => {
        const before = evals[i];
        const after = evals[i + 1];
        const isWhiteMove = i % 2 === 0;

        const winBefore = cpToWinPercent(before.cp, before.mate);
        const winAfter = cpToWinPercent(after.cp, after.mate);

        const playerWinBefore = isWhiteMove ? winBefore : 100 - winBefore;
        const playerWinAfter = isWhiteMove ? winAfter : 100 - winAfter;
        const winLoss = Math.max(0, playerWinBefore - playerWinAfter);

        const game = new Chess(positions[i]);
        const historyMove = game.moves({ verbose: true }).find((mv) => mv.san === m.san);
        const uciPlayed = historyMove
          ? `${historyMove.from}${historyMove.to}${historyMove.promotion || ''}`
          : '';

        const matBefore = getMaterialBalance(positions[i]);
        const matAfter = getMaterialBalance(positions[i + 1]);
        const playerMatDiff = isWhiteMove ? matAfter - matBefore : matBefore - matAfter;

        // Бриллиантовый ход: игрок отдал материал (или не забрал), но сохранил/улучшил позицию и это топ-ход
        const isBrilliant =
          i > 10 &&
          playerMatDiff <= -1 &&
          winLoss <= 1.5 &&
          playerWinAfter >= 55 &&
          uciPlayed === before.bestMove;

        const isCloudBook = i <= 12 && before.source === 'cloud' && after.source === 'cloud';
        const cls = classifyMove(winLoss, uciPlayed === before.bestMove, isCloudBook, isBrilliant);
        const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669));

        return {
          ...m,
          evalAfter: after,
          bestMoveBefore: before.bestMove,
          label: cls.label,
          color: cls.color,
          badge: cls.badge,
          accuracy: Math.round(acc),
          winPercentAfter: winAfter,
        };
      });

      setMovesData(updated);
      setStatusText('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка движка';
      alert(msg);
      setStatusText('');
    } finally {
      setAnalyzing(false);
    }
  };

  const askCoach = async (customPrompt?: string) => {
    const question = customPrompt || chatInput;
    if (!question.trim()) return;
    if (!apiKey) {
      setShowKeyModal(true);
      return;
    }

    setChatLoading(true);
    setChatAnswer('');
    const currentFen = positions[currentIdx];
    const currentMove = currentIdx > 0 ? movesData[currentIdx - 1] : null;

    const prompt = `Ты опытный шахматный тренер как Coach на Chess.com. Отвечай живо, кратко и понятно по-русски (3-4 предложения).
Позиция (FEN): ${currentFen}
${
  currentMove
    ? `Сделанный ход: ${currentMove.san} (метка: ${currentMove.label}). Лучший ход движка был: ${currentMove.bestMoveBefore}. Главная линия: ${currentMove.evalAfter.pv}`
    : 'Начальная позиция.'
}
Вопрос ученика: ${question}`;

    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
          }),
        }
      );
      const data = await resp.json();
      const text =
        data?.candidates?.[0]?.content?.parts?.[0]?.text ||
        data?.error?.message ||
        'Не удалось получить ответ от ИИ.';
      setChatAnswer(text);
      if (!customPrompt) setChatInput('');
    } catch {
      setChatAnswer('Ошибка сети при обращении к Gemini API.');
    } finally {
      setChatLoading(false);
    }
  };

  const currentMove = currentIdx > 0 ? movesData[currentIdx - 1] : null;
  const currentEval = currentMove?.evalAfter;

  const evalText = (() => {
    if (!currentEval || currentEval.depth === 0) return '0.0';
    if (currentEval.mate !== null) return `M${Math.abs(currentEval.mate)}`;
    if (currentEval.cp !== null) {
      const val = (currentEval.cp / 100).toFixed(1);
      return currentEval.cp > 0 ? `+${val}` : val;
    }
    return '0.0';
  })();

  const whiteBarPercent = currentEval
    ? cpToWinPercent(currentEval.cp, currentEval.mate)
    : 50;

  // Стрелки: зеленая = лучший ход движка, красная/желтая = сделанный плохой ход
  const arrows: [string, string, string][] = (() => {
    const list: [string, string, string][] = [];
    if (currentMove && currentMove.bestMoveBefore && currentMove.bestMoveBefore.length >= 4) {
      list.push([
        currentMove.bestMoveBefore.slice(0, 2),
        currentMove.bestMoveBefore.slice(2, 4),
        'rgba(34, 197, 94, 0.85)',
      ]);
    }
    return list;
  })();

  const whiteMoves = movesData.filter((m, i) => i % 2 === 0 && m.evalAfter.depth !== 0);
  const blackMoves = movesData.filter((m, i) => i % 2 === 1 && m.evalAfter.depth !== 0);
  const avgAcc = (arr: MoveAnalysis[]) =>
    arr.length ? Math.round(arr.reduce((s, m) => s + m.accuracy, 0) / arr.length) : null;

  const countLabels = (isWhite: boolean) => {
    const list = movesData.filter((_, i) => (i % 2 === 0) === isWhite);
    return {
      brilliant: list.filter((m) => m.label === 'Бриллиант').length,
      best: list.filter((m) => m.label === 'Лучший').length,
      inaccuracy: list.filter((m) => m.label === 'Неточность').length,
      mistake: list.filter((m) => m.label === 'Ошибка').length,
      blunder: list.filter((m) => m.label === 'Зевок').length,
    };
  };

  const isAnalyzed = whiteMoves.length > 0;
  const wStats = countLabels(true);
  const bStats = countLabels(false);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col max-w-md mx-auto pb-8">
      <header className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800 bg-slate-900 sticky top-0 z-20">
        <span className="font-bold text-base tracking-tight flex items-center gap-1.5">
          AI Chess Review
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setSoundOn((s) => !s)}
            className="p-2 rounded-lg bg-slate-800 text-slate-300"
            title="Звук ходов"
          >
            {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setShowKeyModal(true)}
            className={`px-2 py-1.5 rounded-lg text-xs flex items-center gap-1 ${
              apiKey
                ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                : 'bg-amber-950 text-amber-300 border border-amber-800'
            }`}
          >
            <Key className="w-3.5 h-3.5" />
            {apiKey ? 'Ключ' : 'API'}
          </button>
          <button
            onClick={() => setShowImport(true)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1"
          >
            <Upload className="w-3.5 h-3.5" /> PGN
          </button>
        </div>
      </header>

      {/* Полоска оценки */}
      <div className="px-3 pt-2.5">
        <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
          <span>
            Оценка: <strong className="text-white">{evalText}</strong>
            {currentEval?.depth ? (
              <span className="text-[10px] text-slate-500 ml-1.5">
                ({currentEval.source === 'cloud' ? 'Cloud' : 'SF18'} d{currentEval.depth})
              </span>
            ) : null}
          </span>
          {avgAcc(whiteMoves) !== null && (
            <span>
              Точность: ⬜ {avgAcc(whiteMoves)}% | ⬛ {avgAcc(blackMoves)}%
            </span>
          )}
        </div>
        <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden flex">
          <div
            className="bg-slate-100 transition-all duration-300"
            style={{ width: `${whiteBarPercent}%` }}
          />
        </div>
      </div>

      {/* Интерактивный график перевеса (как на Chess.com) */}
      {isAnalyzed && (
        <div className="px-3 pt-2">
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-1.5">
            <svg viewBox={`0 0 ${movesData.length} 40`} className="w-full h-10 overflow-visible">
              <line x1="0" y1="20" x2={movesData.length} y2="20" stroke="#334155" strokeWidth="0.4" />
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="0.9"
                points={movesData
                  .map((m, idx) => `${idx + 0.5},${40 - (m.winPercentAfter / 100) * 40}`)
                  .join(' ')}
              />
              {currentIdx > 0 && (
                <line
                  x1={currentIdx - 0.5}
                  y1="0"
                  x2={currentIdx - 0.5}
                  y2="40"
                  stroke="#22c55e"
                  strokeWidth="0.6"
                />
              )}
              {movesData.map((m, idx) => (
                <rect
                  key={idx}
                  x={idx}
                  y="0"
                  width="1"
                  height="40"
                  fill="transparent"
                  onClick={() => goToMove(idx + 1)}
                />
              ))}
            </svg>
          </div>
        </div>
      )}

      {/* Шахматная доска */}
      <div className="px-3 pt-2">
        <div className="rounded-xl overflow-hidden shadow-lg border border-slate-800">
          <Chessboard
            position={positions[currentIdx]}
            boardOrientation={orientation}
            arePiecesDraggable={false}
            customArrows={arrows as never}
            customDarkSquareStyle={{ backgroundColor: '#779556' }}
            customLightSquareStyle={{ backgroundColor: '#ebecd0' }}
          />
        </div>
      </div>

      {/* Карточка текущего хода */}
      <div className="px-3 pt-2.5">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2">
          {currentMove ? (
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="font-bold text-base">{currentMove.san}</span>
                {currentMove.badge && (
                  <span
                    className="px-2 py-0.5 rounded-md text-xs font-bold text-slate-950"
                    style={{ backgroundColor: currentMove.color }}
                  >
                    {currentMove.badge} {currentMove.label}
                  </span>
                )}
              </div>
              {currentMove.bestMoveBefore && (
                <span className="text-xs text-slate-400 mt-0.5">
                  Лучший ход:{' '}
                  <span className="text-emerald-400 font-mono">
                    {currentMove.bestMoveBefore}
                  </span>
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs text-slate-400">
              {statusText || 'Начальная позиция — нажмите «Анализ»'}
            </span>
          )}

          <button
            onClick={runFullAnalysis}
            disabled={analyzing}
            className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-70 text-xs font-bold flex items-center gap-1.5 shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {analyzing ? `${progress}%` : 'Анализ'}
          </button>
        </div>
      </div>

      {/* Кнопки навигации */}
      <div className="px-3 pt-2 grid grid-cols-4 gap-2">
        <button
          onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          className="py-2.5 bg-slate-900 border border-slate-800 rounded-xl flex items-center justify-center active:bg-slate-800"
        >
          <RotateCw className="w-4 h-4" />
        </button>
        <button
          onClick={() => goToMove(0)}
          className="py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs font-bold active:bg-slate-800"
        >
          В начало
        </button>
        <button
          onClick={() => goToMove(currentIdx - 1)}
          className="py-2.5 bg-slate-900 border border-slate-800 rounded-xl flex items-center justify-center active:bg-slate-800"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <button
          onClick={() => goToMove(currentIdx + 1)}
          className="py-2.5 bg-slate-900 border border-slate-800 rounded-xl flex items-center justify-center active:bg-slate-800"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Лента ходов */}
      <div className="px-3 pt-2.5">
        <div ref={movesScrollRef} className="flex gap-1.5 overflow-x-auto pb-1.5">
          {movesData.map((m, idx) => {
            const isActive = currentIdx === idx + 1;
            return (
              <button
                key={idx}
                data-active={isActive}
                onClick={() => goToMove(idx + 1)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium shrink-0 border flex items-center gap-1 ${
                  isActive
                    ? 'bg-slate-800 border-emerald-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-300'
                }`}
              >
                <span className="text-slate-500">
                  {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}.` : ''}
                </span>
                <span>{m.san}</span>
                {m.badge && (
                  <span style={{ color: m.color }} className="font-bold">
                    {m.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Сводка по партии (как в отчёте Chess.com) */}
      {isAnalyzed && (
        <div className="px-3 pt-2">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-2.5 text-xs">
            <div className="grid grid-cols-3 text-center text-slate-400 pb-1.5 border-b border-slate-800 font-semibold">
              <span>Белые</span>
              <span>Категория</span>
              <span>Чёрные</span>
            </div>
            <div className="divide-y divide-slate-800/60">
              <div className="grid grid-cols-3 text-center py-1 text-cyan-400">
                <span>{wStats.brilliant}</span>
                <span>!! Бриллиант</span>
                <span>{bStats.brilliant}</span>
              </div>
              <div className="grid grid-cols-3 text-center py-1 text-emerald-400">
                <span>{wStats.best}</span>
                <span>★ Лучший</span>
                <span>{bStats.best}</span>
              </div>
              <div className="grid grid-cols-3 text-center py-1 text-yellow-400">
                <span>{wStats.inaccuracy}</span>
                <span>?! Неточность</span>
                <span>{bStats.inaccuracy}</span>
              </div>
              <div className="grid grid-cols-3 text-center py-1 text-orange-400">
                <span>{wStats.mistake}</span>
                <span>? Ошибка</span>
                <span>{bStats.mistake}</span>
              </div>
              <div className="grid grid-cols-3 text-center py-1 text-red-400">
                <span>{wStats.blunder}</span>
                <span>?? Зевок</span>
                <span>{bStats.blunder}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ИИ-Тренер */}
      <div className="px-3 pt-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-indigo-400 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> ИИ-Тренер по позиции
            </span>
            <button
              onClick={() => askCoach('Объясни текущий ход и главную идею в этой позиции')}
              className="text-[11px] bg-indigo-950 text-indigo-300 border border-indigo-800 px-2 py-0.5 rounded-md"
            >
              Объяснить ход
            </button>
          </div>

          {chatLoading && (
            <p className="text-xs text-slate-400 py-2">Тренер изучает позицию...</p>
          )}
          {chatAnswer && (
            <div className="text-xs text-slate-200 bg-slate-950/80 border border-slate-800 rounded-lg p-2.5 mb-2 leading-relaxed">
              {chatAnswer}
            </div>
          )}

          <div className="flex gap-1.5">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Спросите тренера о позиции..."
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={() => askCoach()}
              className="px-3 py-2 bg-indigo-600 rounded-lg text-white flex items-center justify-center"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Окно вставки PGN */}
      {showImport && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-4">
            <h3 className="font-bold text-sm mb-2">
              Вставьте PGN партии (с Chess.com или Lichess)
            </h3>
            <textarea
              rows={7}
              value={pgnInput}
              onChange={(e) => setPgnInput(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs font-mono mb-3"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowImport(false)}
                className="px-3 py-2 rounded-lg bg-slate-800 text-xs"
              >
                Отмена
              </button>
              <button
                onClick={() => loadPgn(pgnInput)}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-xs font-bold"
              >
                Загрузить партию
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Окно ввода API-ключа */}
      {showKeyModal && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-4">
            <h3 className="font-bold text-sm mb-1">Бесплатный ключ Google AI Studio</h3>
            <p className="text-xs text-slate-400 mb-3">
              Ключ сохраняется только в памяти вашего телефона и нужен для работы ИИ-тренера.
            </p>
            <input
              id="key-input"
              type="password"
              defaultValue={apiKey}
              placeholder="AIzaSy..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs mb-3"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowKeyModal(false)}
                className="px-3 py-2 rounded-lg bg-slate-800 text-xs"
              >
                Закрыть
              </button>
              <button
                onClick={() => {
                  const el = document.getElementById('key-input') as HTMLInputElement;
                  saveKey(el?.value || '');
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-xs font-bold"
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
      }
