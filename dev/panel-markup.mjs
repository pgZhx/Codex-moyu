import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from '../src/config.mjs';

export async function panelMarkup({ withAnthropic = false, initial = 'system' } = {}) {
  if (!['system', 'light', 'dark'].includes(initial)) throw new Error('未知外观选项');
  // Same assets as MoyuMac.swift, with no network or local font installation.
  const encode = async file => (await readFile(path.join(ROOT, file))).toString('base64');
  let css = '';
  const fonts = [
    ['MoyuSerif-Regular.ttf', 'Moyu Serif', '100 549'],
    ['MoyuSerif-Bold.ttf', 'Moyu Serif', '550 900'],
  ];
  if (withAnthropic) fonts.push(['AnthropicSerif.ttf', 'Moyu Anthropic', '300 800']);
  for (const [file, family, weight] of fonts) {
    const bytes = await encode('fonts/' + file);
    css += `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;` +
      `src:url(data:font/ttf;base64,${bytes}) format('truetype')}\n`;
  }
  for (const [file, name] of [['fish.png','poster'], ['tide.png','day'], ['tide-night.png','night'],
    ['studio.png','silk'], ['studio-night.png','dusk']]) {
    css += `:root{--${name}:url(data:image/png;base64,${await encode('art/' + file)})}`;
  }
  const template = (await readFile(path.join(ROOT, 'scripts/MacPanel.html'), 'utf8')).replaceAll('\r\n', '\n');
  return template.replace('/*BUNDLED_FONTS*/', css).replace('/*SWIM_PNG*/', await encode('art/swim.png'))
    .replace('/*INITIAL_APPEARANCE*/', initial);
}
