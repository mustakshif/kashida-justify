// IIFE entry: exposes the whole API as `window.KashidaJustify` and registers <kashida-text>.
export * from './index';
export { autoJustify, readDataOptions, DEFAULT_AUTO_SELECTOR } from './auto';
export { defineKashidaText, KashidaTextElement, KASHIDA_TEXT_TAG } from './element';
export { parseDeclarativeOptions } from './declarative';
