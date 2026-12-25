import { computeQaSummary, statusDisplayLabel } from '../shared/qa-utils';
import type {
  CalloutAnnotation,
  CaptureAsset,
  CaptureSession,
  QaChecklistItem,
  QaGuide,
  ReportFormatTarget
} from '../shared/types';
import { formatTimeSec } from './report-formatter';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusIcon(status: QaChecklistItem['status']): string {
  switch (status) {
    case 'ok':
      return 'OK';
    case 'open':
      return 'OPEN';
    case 'issue':
      return 'ISSUE';
    case 'na':
      return 'N/A';
    default:
      return 'TODO';
  }
}

function groupBySection(items: QaChecklistItem[]): Array<[string, QaChecklistItem[]]> {
  const map = new Map<string, QaChecklistItem[]>();
  for (const item of items) {
    const key = item.section?.trim() || 'General';
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  return Array.from(map.entries());
}

/**
 * Generates the lightweight executive overview Markdown (GitHub / Jira / Slack).
 */
export function generateQaOverviewMarkdown(
  session: CaptureSession,
  guide: QaGuide,
  assets: CaptureAsset[],
  assetFilenames: Record<string, string> = {},
  target: ReportFormatTarget = 'github'
): string {
  const summary = computeQaSummary(guide);
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const heading = (lvl: 2 | 3, text: string): string => {
    if (target === 'jira') return `h${lvl}. ${text}`;
    if (target === 'slack') return `*${text}*`;
    return `${'#'.repeat(lvl)} ${text}`;
  };
  const bold = (text: string): string => (target === 'slack' || target === 'jira' ? `*${text}*` : `**${text}**`);
  const code = (text: string): string => (target === 'jira' ? `{{${text}}}` : `\`${text}\``);

  const lines: string[] = [];
  lines.push(heading(2, `[QA Overview] ${guide.title}`));
  lines.push(`${bold('Project:')} ${session.name}${session.description?.trim() ? ` — ${session.description.trim()}` : ''}`);
  lines.push(`${bold('Overall Status:')} ${summary.verdictLabel} (${summary.completionPct}% reviewed)`);
  lines.push(
    `${bold('Breakdown:')} ${summary.ok} OK  |  ${summary.open} Open  |  ${summary.issue} Issue  |  ${summary.na} N/A  |  ${summary.untested} Untested  |  ${summary.linkedAssetCount} Evidence`
  );
  lines.push('');

  const flagged = guide.items.filter((i) => i.status === 'issue' || i.status === 'open');
  if (flagged.length > 0) {
    lines.push(heading(3, 'Items Requiring Attention'));
    for (const item of flagged) {
      const files = item.assetIds
        .map((id) => assetFilenames[id] ?? assetMap.get(id)?.name)
        .filter((f): f is string => Boolean(f));
      const latestComment = item.comments[item.comments.length - 1]?.text;
      const suffix = [
        latestComment ? `— ${latestComment}` : '',
        files.length > 0 ? `(${files.map((f) => code(f)).join(', ')})` : ''
      ]
        .filter(Boolean)
        .join(' ');
      lines.push(`- [${statusIcon(item.status)}] ${bold(item.section)}: ${item.title} ${suffix}`.trim());
    }
    lines.push('');
  }

  if (guide.items.length > 0) {
    lines.push(heading(3, 'Summary Checklist'));
    if (target === 'github') {
      lines.push('| Status | Section | Task | Comments | Evidence |');
      lines.push('|--------|---------|------|----------|----------|');
      for (const item of guide.items) {
        const files = item.assetIds
          .map((id) => assetFilenames[id] ?? assetMap.get(id)?.name)
          .filter((f): f is string => Boolean(f));
        const evText = files.length > 0 ? files.map((f) => code(f)).join(', ') : '—';
        lines.push(
          `| ${statusDisplayLabel(item.status)} | ${item.section} | ${item.title} | ${item.comments.length} | ${evText} |`
        );
      }
    } else if (target === 'jira') {
      lines.push('||Status||Section||Task||Comments||Evidence||');
      for (const item of guide.items) {
        const files = item.assetIds
          .map((id) => assetFilenames[id] ?? assetMap.get(id)?.name)
          .filter((f): f is string => Boolean(f));
        const evText = files.length > 0 ? files.map((f) => code(f)).join(', ') : '-';
        lines.push(`|${statusDisplayLabel(item.status)}|${item.section}|${item.title}|${item.comments.length}|${evText}|`);
      }
    } else {
      for (const item of guide.items) {
        lines.push(
          `• [${statusIcon(item.status)}] *${item.section}* — ${item.title} (${item.comments.length} notes, ${item.assetIds.length} captures)`
        );
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

/**
 * Generates the granular supplemental Markdown report (overview + full per-item evidence).
 */
export function generateQaDetailedMarkdown(
  session: CaptureSession,
  guide: QaGuide,
  assets: CaptureAsset[],
  assetFilenames: Record<string, string> = {},
  target: ReportFormatTarget = 'github'
): string {
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const heading = (lvl: 2 | 3 | 4, text: string): string => {
    if (target === 'jira') return `h${lvl}. ${text}`;
    if (target === 'slack') return `*${text}*`;
    return `${'#'.repeat(lvl)} ${text}`;
  };
  const bold = (text: string): string => (target === 'slack' || target === 'jira' ? `*${text}*` : `**${text}**`);
  const code = (text: string): string => (target === 'jira' ? `{{${text}}}` : `\`${text}\``);

  const lines: string[] = [
    generateQaOverviewMarkdown(session, guide, assets, assetFilenames, target).trim(),
    '',
    '---',
    '',
    heading(2, 'Supplemental Findings & Evidence')
  ];

  if (guide.description?.trim()) {
    lines.push(guide.description.trim());
  }
  lines.push('');

  for (const [section, sectionItems] of groupBySection(guide.items)) {
    lines.push(heading(3, section));
    lines.push('');

    for (const item of sectionItems) {
      lines.push(heading(4, `[${statusIcon(item.status)}] ${item.title}`));
      if (item.targetUrl) lines.push(`- ${bold('URL:')} ${item.targetUrl}`);
      if (item.description) lines.push(`- ${bold('Details:')} ${item.description}`);
      if (item.expected) lines.push(`- ${bold('Expected:')} ${item.expected}`);

      if (item.comments.length > 0) {
        lines.push(`- ${bold('Notes & Comments:')}`);
        for (const c of item.comments) {
          const ts = new Date(c.createdAt).toISOString().slice(0, 16).replace('T', ' ');
          const kind = c.kind ? `[${c.kind}] ` : '';
          lines.push(`  - ${code(ts)} ${kind}${c.text}`);
        }
      }

      const linkedAssets = item.assetIds
        .map((id) => assetMap.get(id))
        .filter((a): a is CaptureAsset => Boolean(a));

      if (linkedAssets.length > 0) {
        lines.push(`- ${bold('Linked Evidence:')}`);
        for (const asset of linkedAssets) {
          const filePath = assetFilenames[asset.id] ?? asset.name;
          const vp = `${asset.metadata.viewportWidth}×${asset.metadata.viewportHeight}`;
          lines.push(`  - ${asset.name} (${vp}, ${asset.kind}) — ${code(filePath)}`);

          const callouts = asset.annotations
            .filter((a): a is CalloutAnnotation => a.type === 'callout')
            .sort((a, b) => a.number - b.number);
          for (const c of callouts) {
            lines.push(`    - Callout #${c.number}: ${c.note?.trim() || 'Marked region'}`);
          }
          for (const vn of asset.videoNotes ?? []) {
            lines.push(`    - ${code(formatTimeSec(vn.timeSec))} [${vn.category}] ${vn.text}`);
          }
        }
      }

      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

/**
 * Generates a self-contained, print/PDF-friendly HTML report with:
 * - Lightweight executive overview at the top
 * - Expandable supplemental cards below
 * - Inline base64 image previews AND explicit relative file/ZIP paths
 */
export function generateQaHtmlReport(
  session: CaptureSession,
  guide: QaGuide,
  assets: CaptureAsset[],
  assetFilenames: Record<string, string> = {},
  assetDataUrls: Record<string, string> = {}
): string {
  const summary = computeQaSummary(guide);
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const sections = groupBySection(guide.items);

  const verdictClass =
    summary.verdict === 'pass'
      ? 'pill-ok'
      : summary.verdict === 'attention'
        ? 'pill-open'
        : summary.verdict === 'issues'
          ? 'pill-issue'
          : 'pill-untested';

  const summaryRows = guide.items
    .map((item) => {
      const paths = item.assetIds
        .map((id) => assetFilenames[id] ?? assetMap.get(id)?.name)
        .filter((p): p is string => Boolean(p))
        .map((p) => `<code>${escapeHtml(p)}</code>`)
        .join(' ');
      return `<tr>
        <td><span class="pill pill-${item.status}">${escapeHtml(statusDisplayLabel(item.status))}</span></td>
        <td>${escapeHtml(item.section)}</td>
        <td><a href="#item-${escapeHtml(item.id)}">${escapeHtml(item.title)}</a></td>
        <td>${item.comments.length}</td>
        <td>${paths || '—'}</td>
      </tr>`;
    })
    .join('\n');

  const detailSections = sections
    .map(([section, items]) => {
      const cards = items
        .map((item) => {
          const commentsHtml =
            item.comments.length > 0
              ? `<ul class="comments">${item.comments
                  .map(
                    (c) =>
                      `<li><span class="comment-kind">${escapeHtml(c.kind ?? 'note')}</span> ${escapeHtml(c.text)}</li>`
                  )
                  .join('')}</ul>`
              : '';

          const linked = item.assetIds
            .map((id) => assetMap.get(id))
            .filter((a): a is CaptureAsset => Boolean(a));

          const evidenceHtml =
            linked.length > 0
              ? `<div class="evidence-grid">${linked
                  .map((a) => {
                    const filePath = assetFilenames[a.id] ?? a.name;
                    const dataUrl = assetDataUrls[a.id];
                    const callouts = a.annotations
                      .filter((ann): ann is CalloutAnnotation => ann.type === 'callout')
                      .sort((x, y) => x.number - y.number);
                    const calloutHtml =
                      callouts.length > 0
                        ? `<ul class="callouts">${callouts
                            .map((c) => `<li>#${c.number}: ${escapeHtml(c.note?.trim() || 'Marked region')}</li>`)
                            .join('')}</ul>`
                        : '';
                    return `<figure class="evidence-card">
                      ${
                        dataUrl && a.kind === 'image'
                          ? `<img src="${escapeHtml(dataUrl)}" alt="${escapeHtml(a.name)}" />`
                          : `<div class="media-placeholder">${escapeHtml(a.kind === 'video' ? 'Recording' : 'Capture')}: ${escapeHtml(a.name)}</div>`
                      }
                      <figcaption>
                        <strong>${escapeHtml(a.name)}</strong>
                        <span class="meta">${a.metadata.viewportWidth}×${a.metadata.viewportHeight}</span>
                        <div class="zip-path">File / ZIP path: <code>${escapeHtml(filePath)}</code></div>
                        ${calloutHtml}
                      </figcaption>
                    </figure>`;
                  })
                  .join('')}</div>`
              : '';

          return `<details class="item-card" id="item-${escapeHtml(item.id)}" ${item.status === 'issue' || item.status === 'open' || linked.length > 0 ? 'open' : ''}>
            <summary>
              <span class="pill pill-${item.status}">${escapeHtml(statusDisplayLabel(item.status))}</span>
              <span class="item-title">${escapeHtml(item.title)}</span>
              <span class="item-meta">${item.comments.length} notes · ${linked.length} evidence</span>
            </summary>
            <div class="item-body">
              ${item.targetUrl ? `<p class="meta-line"><strong>URL:</strong> <code>${escapeHtml(item.targetUrl)}</code></p>` : ''}
              ${item.description ? `<p class="meta-line"><strong>Details:</strong> ${escapeHtml(item.description)}</p>` : ''}
              ${item.expected ? `<p class="meta-line"><strong>Expected:</strong> ${escapeHtml(item.expected)}</p>` : ''}
              ${commentsHtml}
              ${evidenceHtml}
            </div>
          </details>`;
        })
        .join('\n');

      return `<section class="qa-section">
        <h2>${escapeHtml(section)}</h2>
        ${cards}
      </section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(guide.title)} — Defect Studio QA Report</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f7fb;
      --surface: #ffffff;
      --border: #d8dde8;
      --text: #111827;
      --muted: #5b6476;
      --accent: #4f46e5;
      --ok: #059669; --ok-bg: #d1fae5;
      --open: #b45309; --open-bg: #fef3c7;
      --issue: #be123c; --issue-bg: #ffe4e6;
      --na: #475569; --na-bg: #e2e8f0;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c0f16;
        --surface: #141923;
        --border: #283044;
        --text: #f3f4f6;
        --muted: #98a2b8;
        --accent: #6366f1;
        --ok: #34d399; --ok-bg: rgba(16, 185, 129, 0.16);
        --open: #fbbf24; --open-bg: rgba(245, 158, 11, 0.16);
        --issue: #fb7185; --issue-bg: rgba(244, 63, 94, 0.16);
        --na: #94a3b8; --na-bg: rgba(148, 163, 184, 0.16);
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; background: var(--bg); color: var(--text); }
    .container { max-width: 1080px; margin: 0 auto; }
    header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 20px; }
    h1 { margin: 0 0 4px; font-size: 22px; }
    h2 { margin: 24px 0 10px; font-size: 16px; }
    .sub { color: var(--muted); margin: 0; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-bottom: 20px; }
    .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .kpi strong { display: block; font-size: 20px; }
    .kpi span { color: var(--muted); font-size: 12px; }
    .pill { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
    .pill-ok { color: var(--ok); background: var(--ok-bg); }
    .pill-open { color: var(--open); background: var(--open-bg); }
    .pill-issue { color: var(--issue); background: var(--issue-bg); }
    .pill-na, .pill-untested { color: var(--na); background: var(--na-bg); }
    table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; margin-bottom: 26px; }
    th, td { text-align: left; padding: 9px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
    td a { color: var(--text); text-decoration: none; font-weight: 600; }
    td a:hover { color: var(--accent); text-decoration: underline; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; padding: 1px 5px; border-radius: 5px; background: rgba(127, 127, 127, 0.14); }
    .item-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; margin-bottom: 10px; }
    .item-card summary { cursor: pointer; list-style: none; display: flex; align-items: center; gap: 10px; padding: 12px 14px; font-weight: 600; }
    .item-title { flex: 1; }
    .item-meta { color: var(--muted); font-size: 12px; font-weight: 500; }
    .item-body { padding: 0 14px 14px; border-top: 1px solid var(--border); }
    .meta-line { margin: 8px 0; }
    .comments { padding-left: 18px; margin: 10px 0; }
    .comment-kind { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--muted); margin-right: 4px; }
    .evidence-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-top: 12px; }
    .evidence-card { margin: 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--bg); }
    .evidence-card img { display: block; width: 100%; height: auto; max-height: 280px; object-fit: contain; background: #090b11; }
    .media-placeholder { padding: 28px 16px; text-align: center; color: var(--muted); font-size: 12px; }
    .evidence-card figcaption { padding: 8px 10px; font-size: 12px; }
    .evidence-card .meta { color: var(--muted); margin-left: 6px; }
    .zip-path { margin-top: 4px; color: var(--muted); }
    .callouts { margin: 6px 0 0; padding-left: 16px; color: var(--muted); }
    @media print {
      body { background: #fff; color: #000; padding: 0; }
      .item-card { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>${escapeHtml(guide.title)}</h1>
        <p class="sub">${escapeHtml(session.name)}${session.description?.trim() ? ` — ${escapeHtml(session.description.trim())}` : ''}</p>
      </div>
      <span class="pill ${verdictClass}">${escapeHtml(summary.verdictLabel)}</span>
    </header>

    <div class="kpi-grid">
      <div class="kpi"><strong>${summary.ok}</strong><span>OK / Pass</span></div>
      <div class="kpi"><strong>${summary.open}</strong><span>Open Items</span></div>
      <div class="kpi"><strong>${summary.issue}</strong><span>Issues Found</span></div>
      <div class="kpi"><strong>${summary.untested}</strong><span>Untested</span></div>
      <div class="kpi"><strong>${summary.na}</strong><span>N/A</span></div>
      <div class="kpi"><strong>${summary.linkedAssetCount}</strong><span>Linked Evidence</span></div>
    </div>

    <h2>Lightweight Overview</h2>
    <table>
      <thead>
        <tr><th>Status</th><th>Section</th><th>Task</th><th>Notes</th><th>File / ZIP Path</th></tr>
      </thead>
      <tbody>
        ${summaryRows || '<tr><td colspan="5">No items recorded.</td></tr>'}
      </tbody>
    </table>

    <h2>Supplemental Findings &amp; Evidence</h2>
    ${detailSections || '<p class="sub">No detailed entries.</p>'}
  </div>
</body>
</html>`;
}
