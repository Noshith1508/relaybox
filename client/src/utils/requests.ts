import type { CapturedRequest } from '@shared/types';

export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
}

const generatedHeaders = new Set([
  'connection',
  'content-length',
  'host',
  'transfer-encoding',
]);

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, () => "'\\''")}'`;
}

export function buildCurlCommand(
  req: Pick<CapturedRequest, 'method' | 'headers' | 'rawBody'>,
  hookUrl: string,
): string {
  const parts = [`curl -X ${shellQuote(req.method)} ${shellQuote(hookUrl)}`];

  for (const [name, rawValue] of Object.entries(req.headers)) {
    if (generatedHeaders.has(name.toLowerCase()) || rawValue == null) {
      continue;
    }
    const value = Array.isArray(rawValue)
      ? rawValue.map(String).join(', ')
      : String(rawValue);
    parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);
  }

  if (req.rawBody.length > 0) {
    parts.push(`--data-raw ${shellQuote(req.rawBody)}`);
  }

  return parts.join(' \\\n  ');
}

export function computeLineDiff(textA: string, textB: string): DiffLine[] {
  const oldLines = textA.length > 0 ? textA.split(/\r?\n/) : [];
  const newLines = textB.length > 0 ? textB.split(/\r?\n/) : [];
  const maxDistance = oldLines.length + newLines.length;
  const frontier = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];

  for (let distance = 0; distance <= maxDistance; distance += 1) {
    trace.push(new Map(frontier));
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const down = frontier.get(diagonal + 1) ?? 0;
      const right = frontier.get(diagonal - 1) ?? 0;
      let oldIndex = diagonal === -distance ||
        (diagonal !== distance && right < down)
        ? down
        : right + 1;
      let newIndex = oldIndex - diagonal;

      while (
        oldIndex < oldLines.length &&
        newIndex < newLines.length &&
        oldLines[oldIndex] === newLines[newIndex]
      ) {
        oldIndex += 1;
        newIndex += 1;
      }
      frontier.set(diagonal, oldIndex);

      if (oldIndex >= oldLines.length && newIndex >= newLines.length) {
        return backtrackDiff(trace, oldLines, newLines);
      }
    }
  }

  return [];
}

function backtrackDiff(
  trace: Map<number, number>[],
  oldLines: string[],
  newLines: string[],
): DiffLine[] {
  let oldIndex = oldLines.length;
  let newIndex = newLines.length;
  const diff: DiffLine[] = [];

  for (let distance = trace.length - 1; distance >= 0; distance -= 1) {
    const frontier = trace[distance];
    const diagonal = oldIndex - newIndex;
    const down = frontier.get(diagonal + 1) ?? 0;
    const right = frontier.get(diagonal - 1) ?? 0;
    const previousDiagonal = diagonal === -distance ||
      (diagonal !== distance && right < down)
      ? diagonal + 1
      : diagonal - 1;
    const previousOldIndex = frontier.get(previousDiagonal) ?? 0;
    const previousNewIndex = previousOldIndex - previousDiagonal;

    while (
      oldIndex > previousOldIndex &&
      newIndex > previousNewIndex
    ) {
      diff.push({ type: 'same', text: oldLines[oldIndex - 1] });
      oldIndex -= 1;
      newIndex -= 1;
    }

    if (distance === 0) {
      break;
    }

    if (oldIndex === previousOldIndex) {
      diff.push({ type: 'added', text: newLines[newIndex - 1] });
      newIndex -= 1;
    } else {
      diff.push({ type: 'removed', text: oldLines[oldIndex - 1] });
      oldIndex -= 1;
    }
  }

  return diff.reverse();
}
