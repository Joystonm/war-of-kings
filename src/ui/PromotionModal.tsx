import { useEffect, useRef } from 'react';
import { audio } from '../audio/audio.ts';
import { useGameStore } from '../game/gameState.ts';
import type { PromotionPiece } from '../game/types.ts';
import { PIECE_GLYPHS, PIECE_LORE, PIECE_NAMES } from '../game/types.ts';

const CHOICES: { piece: PromotionPiece; role: string }[] = [
  { piece: 'q', role: 'The royal blade' },
  { piece: 'r', role: 'The walking fortress' },
  { piece: 'b', role: 'The war-priest' },
  { piece: 'n', role: 'The armored charge' },
];

/** Opens when an Infantry reaches the last rank and must choose what it becomes. */
export function PromotionModal() {
  const pending = useGameStore((s) => s.pendingPromotion);
  const status = useGameStore((s) => s.status);
  const choosePromotion = useGameStore((s) => s.choosePromotion);
  const cancelPromotion = useGameStore((s) => s.cancelPromotion);
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pending) firstRef.current?.focus();
  }, [pending]);

  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelPromotion();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, cancelPromotion]);

  if (!pending) return null;
  const color = status.turn;

  const pick = (piece: PromotionPiece) => {
    void audio.unlock();
    audio.play('click', { volume: 0.7 });
    choosePromotion(piece);
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="promotion-title">
      <div className="panel promotion-panel">
        <div className="panel-head">
          <div>
            <span className="panel-eyebrow">A warrior ascends</span>
            <h2 className="panel-title" id="promotion-title">
              {color === 'w' ? 'White' : 'Black'} Infantry reaches the last rank
            </h2>
          </div>
        </div>
        <div className="panel-body">
          <p className="promotion-lead">Choose the warrior this soldier will become.</p>
          <div className="promotion-grid">
            {CHOICES.map(({ piece, role }, i) => (
              <button
                key={piece}
                ref={i === 0 ? firstRef : undefined}
                type="button"
                className="promotion-card"
                data-color={color}
                onClick={() => pick(piece)}
                title={PIECE_LORE[piece]}
              >
                <span className="promotion-glyph">{PIECE_GLYPHS[piece][color]}</span>
                <span className="promotion-name">{PIECE_NAMES[piece]}</span>
                <span className="promotion-role">{role}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="panel-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={cancelPromotion}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
