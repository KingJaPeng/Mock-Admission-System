/** 前端展示用的梯度计算；正式投档由后端 AdmissionEngine 执行。 */
(function (global) {
  'use strict';

  function normalize(params) {
    params = params || {};
    var L = Number(params.L);
    var G1 = Number(params.G1);
    var delta = Number(params.delta);
    if (!isFinite(L)) L = 492;
    if (!isFinite(G1)) G1 = 712;
    if (!isFinite(delta) || delta <= 0) delta = 40;
    if (G1 < L) G1 = L;
    return { L: L, G1: G1, delta: delta };
  }

  function tierOf(score, params) {
    var p = normalize(params);
    if (score < p.L) return null;
    if (score >= p.G1) return 1;
    return Math.ceil((p.G1 - score) / p.delta) + 1;
  }

  function tierLines(params) {
    var p = normalize(params);
    var count = Math.max(1, Math.ceil((p.G1 - p.L) / p.delta) + 1);
    var out = [];
    for (var k = 1; k <= count; k++) {
      if (k === 1) {
        out.push({
          tier: 1,
          min: p.G1,
          max: p.G1,
          label: '第1梯度 ≥ ' + p.G1
        });
        continue;
      }
      var lo = k === count ? Math.max(p.L, p.G1 - (k - 1) * p.delta) : p.G1 - (k - 1) * p.delta;
      var hi = p.G1 - (k - 2) * p.delta;
      out.push({
        tier: k,
        min: lo,
        max: hi,
        label: '第' + k + '梯度[' + lo + ', ' + hi + ')'
      });
    }
    return out;
  }

  global.Rules = { tierOf: tierOf, tierLines: tierLines };
})(typeof window !== 'undefined' ? window : globalThis);
