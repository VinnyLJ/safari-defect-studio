import type { CalloutAnnotation, CaptureAsset, CaptureSession, VideoTimestampNote } from '../shared/types';

export function formatTimeSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function collectCalloutSteps(assets: CaptureAsset[]): Array<{ assetName: string; number: number; note: string }> {
  const rows: Array<{ assetName: string; number: number; note: string }> = [];
  for (const asset of assets) {
    const callouts = asset.annotations
      .filter((a): a is CalloutAnnotation => a.type === 'callout')
      .sort((a, b) => a.number - b.number);
    for (const c of callouts) {
      rows.push({
        assetName: asset.metadata.presetName || asset.name,
        number: c.number,
        note: c.note?.trim() || `Callout #${c.number}`
      });
    }
  }
  return rows;
}

export function collectVideoNotes(assets: CaptureAsset[]): Array<{ assetName: string; note: VideoTimestampNote }> {
  const rows: Array<{ assetName: string; note: VideoTimestampNote }> = [];
  for (const asset of assets) {
    const notes = [...(asset.videoNotes ?? [])].sort((a, b) => a.timeSec - b.timeSec);
    for (const n of notes) {
      rows.push({ assetName: asset.name, note: n });
    }
  }
  return rows;
}

/**
 * Generates ready-to-paste report markup in GitHub Flavored Markdown,
 * Jira wiki/markdown, or Slack mrkdwn.
 */
export function generateReportMarkdown(
  session: CaptureSession,
  assets: CaptureAsset[],
  assetFilenames: Record<string, string> = {}
): string {
  const r = session.report;
  const target = r.formatTarget;
  const title = r.title.trim() || session.name;
  const firstMeta = assets[0]?.metadata;
  const callouts = collectCalloutSteps(assets);
  const videoNotes = collectVideoNotes(assets);

  const heading = (level: 2 | 3, text: string): string => {
    if (target === 'jira') return `h${level}. ${text}`;
    if (target === 'slack') return `*${text}*`;
    return `${'#'.repeat(level)} ${text}`;
  };

  const bold = (text: string): string => (target === 'slack' || target === 'jira' ? `*${text}*` : `**${text}**`);
  const code = (text: string): string => (target === 'jira' ? `{{${text}}}` : `\`${text}\``);

  const lines: string[] = [];

  if (r.mode === 'defect') {
    lines.push(heading(2, `[Defect] ${title}`));
    lines.push(
      `${bold('Severity:')} ${r.severity.toUpperCase()}${r.component ? `  |  ${bold('Area:')} ${r.component}` : ''}`
    );
    if (session.description?.trim()) {
      lines.push(`${bold('Project:')} ${session.name} — ${session.description.trim()}`);
    }
    lines.push('');

    if (r.summary.trim()) {
      lines.push(heading(3, 'Summary'));
      lines.push(r.summary.trim());
      lines.push('');
    }

    lines.push(heading(3, 'Steps to Reproduce'));
    const steps = r.steps.filter((s) => s.trim().length > 0);
    if (steps.length > 0) {
      steps.forEach((s, i) => lines.push(`${i + 1}. ${s.trim()}`));
    } else if (callouts.length > 0) {
      callouts.forEach((c, i) => lines.push(`${i + 1}. [${c.assetName}] ${c.note}`));
    } else {
      lines.push('1. _Add steps to reproduce_');
    }
    lines.push('');

    lines.push(heading(3, 'Expected Behavior'));
    lines.push(r.expected.trim() || '_Describe expected behavior_');
    lines.push('');

    lines.push(heading(3, 'Actual Behavior'));
    lines.push(r.actual.trim() || '_Describe actual behavior_');
    lines.push('');
  } else {
    lines.push(heading(2, `[Guidance] ${title}`));
    lines.push(
      `${bold('Feedback Type:')} ${r.feedbackType}${r.component ? `  |  ${bold('Area:')} ${r.component}` : ''}`
    );
    if (session.description?.trim()) {
      lines.push(`${bold('Project:')} ${session.name} — ${session.description.trim()}`);
    }
    lines.push('');

    lines.push(heading(3, 'Context & Summary'));
    lines.push(r.summary.trim() || '_Add brief review context_');
    lines.push('');

    lines.push(heading(3, 'Walkthrough Notes'));
    const walkthrough: string[] = [];
    const customSteps = r.steps.filter((s) => s.trim().length > 0);
    if (customSteps.length > 0) {
      customSteps.forEach((s) => walkthrough.push(s.trim()));
    } else {
      callouts.forEach((c) => walkthrough.push(`[${c.assetName} #${c.number}] ${c.note}`));
      videoNotes.forEach((v) =>
        walkthrough.push(`[${v.assetName} @ ${formatTimeSec(v.note.timeSec)} (${v.note.category})] ${v.note.text}`)
      );
    }
    if (walkthrough.length > 0) {
      walkthrough.forEach((w, i) => lines.push(`${i + 1}. ${w}`));
    } else {
      lines.push('1. _Add numbered callouts or walkthrough notes_');
    }
    lines.push('');

    if (r.nextSteps.trim()) {
      lines.push(heading(3, 'Recommended Next Steps'));
      lines.push(r.nextSteps.trim());
      lines.push('');
    }
  }

  if (assets.length > 0) {
    const folderMap = new Map((session.folders ?? []).map((f) => [f.id, f.name]));
    const allTags = Array.from(new Set(assets.flatMap((a) => a.tags ?? []))).sort();
    lines.push(heading(3, 'Captured Evidence'));
    if (allTags.length > 0) {
      lines.push(`${bold('Tags:')} ${allTags.map((t) => code(`#${t}`)).join(' ')}`);
    }
    if (target === 'github') {
      lines.push('| # | Capture | Type | Viewport | File |');
      lines.push('|---|---------|------|----------|------|');
      assets.forEach((a, i) => {
        const vp = `${a.metadata.viewportWidth}×${a.metadata.viewportHeight}${a.metadata.clampedByScreen ? ' (clamped)' : ''}`;
        const fname = assetFilenames[a.id] ?? a.name;
        const typeLabel = a.kind === 'video' ? 'Recording' : a.metadata.mode;
        const folderLabel = a.folderId ? folderMap.get(a.folderId) : undefined;
        const capLabel = folderLabel ? `[${folderLabel}] ${a.name}` : a.name;
        lines.push(`| ${i + 1} | ${capLabel} | ${typeLabel} | ${vp} | ${code(fname)} |`);
      });
    } else if (target === 'jira') {
      lines.push('||#||Capture||Type||Viewport||File||');
      assets.forEach((a, i) => {
        const vp = `${a.metadata.viewportWidth}x${a.metadata.viewportHeight}`;
        const fname = assetFilenames[a.id] ?? a.name;
        lines.push(`|${i + 1}|${a.name}|${a.kind === 'video' ? 'Recording' : a.metadata.mode}|${vp}|${code(fname)}|`);
      });
    } else {
      assets.forEach((a, i) => {
        const fname = assetFilenames[a.id] ?? a.name;
        lines.push(`• ${i + 1}. ${a.name} (${a.metadata.viewportWidth}×${a.metadata.viewportHeight}) — ${code(fname)}`);
      });
    }
    lines.push('');
  }

  if (videoNotes.length > 0 && r.mode === 'defect') {
    lines.push(heading(3, 'Video Timestamp Notes'));
    for (const v of videoNotes) {
      lines.push(`- ${code(formatTimeSec(v.note.timeSec))} [${v.note.category}] (${v.assetName}): ${v.note.text}`);
    }
    lines.push('');
  }

  if (firstMeta) {
    const envLines = [
      `URL: ${firstMeta.url || 'N/A'}`,
      `Page Title: ${firstMeta.title || 'N/A'}`,
      `DPR: ${firstMeta.dpr}`,
      `Captured: ${firstMeta.capturedAt}`,
      `User-Agent: ${firstMeta.userAgent}`
    ];
    if (target === 'github') {
      lines.push('<details>');
      lines.push('<summary>Environment Details</summary>');
      lines.push('');
      envLines.forEach((l) => lines.push(`- ${l}`));
      lines.push('</details>');
    } else if (target === 'jira') {
      lines.push('{panel:title=Environment Details}');
      envLines.forEach((l) => lines.push(l));
      lines.push('{panel}');
    } else {
      lines.push(heading(3, 'Environment'));
      lines.push('```');
      envLines.forEach((l) => lines.push(l));
      lines.push('```');
    }
  }

  return lines.join('\n').trim() + '\n';
}
