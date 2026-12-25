// The Simple block pack shown in menus. Bigger than 350 ordinary building blocks.
// What this file does: lists kids-safe blocks for the catalog and Guide Book.
// What it never does: no network calls, no telemetry, no npm packages.
import { KIDS_SAFE_BLOCKS } from './features.mjs';

export function blockPack({ kids = true } = {}) {
  const all = [...KIDS_SAFE_BLOCKS].sort();
  const blocks = kids ? all : all;
  return {
    id: 'block-pack',
    title: 'Block pack',
    count: blocks.length,
    blocks,
    note: 'This pack lists ' + blocks.length + ' ordinary building blocks.',
  };
}

export function blockPackBiggerThan(n = 350) {
  return blockPack().count > n;
}
