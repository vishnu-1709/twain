import type { RadarSummary } from '../../core/radar';
import { copy } from '../../shared/copy';

/** Local-only weekly count of hidden AI instructions on sites Twain can read. */
export function RadarCard({ summary }: { summary: RadarSummary }) {
  return (
    <section class="card" data-testid="radar" aria-labelledby="radar-title">
      <div class="card-head">
        <h3 id="radar-title">{copy.radar.title(summary.total)}</h3>
        <span class="muted mono">{summary.week}</span>
      </div>
      {summary.sites.length === 0 ? <p class="muted">{copy.radar.none}</p> : null}
      {summary.sites.map((s) => (
        <details key={s.origin}>
          <summary class="log">
            {new URL(s.origin).host} · {s.count}
          </summary>
          {s.snippets.map((sn, i) => (
            <div class="finding" key={i}>
              <span class="kicker">{copy.attacks.kinds[sn.kind] ?? sn.kind}</span>
              <span class="snippet">{sn.snippet}</span>
            </div>
          ))}
        </details>
      ))}
      <span class="muted">{copy.radar.local}</span>
    </section>
  );
}
