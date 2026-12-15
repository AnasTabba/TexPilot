import { useId } from 'react';
import { useLanguage } from '../shared/i18n';
import type { Rect } from './cut-plan';
import './cut-layout.css';

// SVG units are CSS px at a 300 px parent; text is 14+ there and scales up with the parent.
const VIEW_W = 300, LEFT = 32, RIGHT = 12, TOP = 44, BOTTOM = 8, MAX_H = 420;
const MIN_LABEL_W = 22, MIN_LABEL_H = 18;

export default function CutLayout({ width, height, pieces, blocked }:
  { width: number; height: number; pieces: Rect[]; blocked: Rect[] }) {
  const { t } = useLanguage();
  const hatch = `cut-hatch-${useId().replace(/:/g, '')}`;
  const scale = Math.min((VIEW_W - LEFT - RIGHT) / width, MAX_H / height);
  const w = width * scale, h = height * scale;
  const x0 = LEFT + (VIEW_W - LEFT - RIGHT - w) / 2, y0 = TOP;
  const viewH = y0 + h + BOTTOM;
  const rect = (r: Rect) => ({ x: x0 + r.x * scale, y: y0 + r.y * scale, width: r.width * scale, height: r.height * scale });
  const wLabel = t(`Width ${width} mm`, `چوڑائی ${width} mm`);
  const gLabel = t(`Grain ${height} mm`, `دھاگے کی سمت ${height} mm`);
  const desc = t(
    `Sheet ${width} by ${height} mm, ${pieces.length} pieces, ${blocked.length} blocked areas. Origin top left.`,
    `شیٹ ${width} × ${height} mm، ${pieces.length} ٹکڑے، ${blocked.length} بند حصے۔ آغاز اوپر بائیں۔`,
  );

  return (
    <figure className="cut-layout" dir="ltr">
      <svg viewBox={`0 0 ${VIEW_W} ${viewH}`} role="img" aria-labelledby={`${hatch}-t ${hatch}-d`}>
        <title id={`${hatch}-t`}>{t('Cutting layout', 'کٹائی کا نقشہ')}</title>
        <desc id={`${hatch}-d`}>{desc}</desc>
        <defs>
          <pattern id={hatch} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" className="cut-block-fill" />
            <line x1="0" y1="0" x2="0" y2="8" className="cut-hatch" />
          </pattern>
        </defs>
        <rect x={x0} y={y0} width={w} height={h} className="cut-sheet" />
        {pieces.map((p, i) => {
          const r = rect(p);
          return (
            <g key={i}>
              <rect {...r} className="cut-piece" />
              {r.width >= MIN_LABEL_W && r.height >= MIN_LABEL_H && pieces.length <= 99 && (
                <text x={r.x + r.width / 2} y={r.y + r.height / 2} className="cut-num">{i + 1}</text>
              )}
            </g>
          );
        })}
        {blocked.map((b, i) => <rect key={i} {...rect(b)} fill={`url(#${hatch})`} className="cut-blocked" />)}
        <circle cx={x0} cy={y0} r="3.5" className="cut-origin" />
        <text x={x0 - 6} y={y0 - 6} textAnchor="end" className="cut-note">0,0</text>
        <g className="cut-dim">
          <line x1={x0} y1={y0 - 24} x2={x0 + w} y2={y0 - 24} />
          <line x1={x0} y1={y0 - 29} x2={x0} y2={y0 - 19} />
          <line x1={x0 + w} y1={y0 - 29} x2={x0 + w} y2={y0 - 19} />
          <line x1={x0 - 22} y1={y0} x2={x0 - 22} y2={y0 + h} />
          <line x1={x0 - 27} y1={y0} x2={x0 - 17} y2={y0} />
          <line x1={x0 - 27} y1={y0 + h} x2={x0 - 17} y2={y0 + h} />
        </g>
        <text x={x0 + w / 2} y={y0 - 30} textAnchor="middle" className="cut-note">{wLabel}</text>
        {h >= 145 && <text transform={`translate(${x0 - 28} ${y0 + h / 2}) rotate(-90)`} textAnchor="middle" className="cut-note">{gLabel}</text>}
      </svg>
      <figcaption className="cut-legend">
        {h < 145 && <span>↓ {gLabel}</span>}
        <span><svg width="16" height="16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" className="cut-piece" /></svg>{t('Piece', 'ٹکڑا')}</span>
        {blocked.length > 0 && (
          <span><svg width="16" height="16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" fill={`url(#${hatch})`} className="cut-blocked" /></svg>{t('Blocked, with clearance', 'بند حصہ، گنجائش سمیت')}</span>
        )}
      </figcaption>
    </figure>
  );
}
