'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CanvasUtils = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function drawBackground(ctx, cache, width, height) {
    ctx.drawImage(cache, 0, 0, width, height);
  }

  function drawCenteredSprite(ctx, sprite, centerX, centerY, dpr) {
    const width = sprite.width / dpr;
    const height = sprite.height / dpr;
    ctx.drawImage(sprite, centerX - width / 2, centerY - height / 2, width, height);
  }

  return { drawBackground, drawCenteredSprite };
});
