import { icons as mingcuteIcons } from '@iconify-json/mingcute';
import { defineConfig, presetIcons } from 'unocss';
import type { UserConfig } from 'unocss';

const config: UserConfig = defineConfig({
  presets: [
    presetIcons({
      collections: {
        mingcute: () => mingcuteIcons,
      },
      extraProperties: {
        display: 'inline-block',
        'vertical-align': '-0.125em',
        'flex-shrink': '0',
      },
    }),
  ],
  content: {
    pipeline: {
      include: [/\.(html|ts)($|\?)/],
    },
  },
});

export default config;
