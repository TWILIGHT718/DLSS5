// Weighted Welford update on pre-clamp RGB residuals. One observation has zero M2.
export function accumulate(mean, m2, p, previous, weight, head, offset) {
  const fraction = weight / (previous + weight);
  let squared = 0;
  for (let c = 0; c < 3; c++) {
    const i = 3*p + c;
    const delta = head[offset+c] * 0.25 - mean[i];
    mean[i] += fraction * delta;
    squared += delta * delta;
  }
  m2[p] += previous * fraction * squared / 3;
}

export function finishOverlap(m2, norm) {
  for (let p = 0; p < norm.length; p++) m2[p] /= norm[p];
}

export function overlapRisk(variance) {
  // A standard deviation of 5 display codes gives half the maximum penalty.
  const threshold = (5/255)**2;
  return variance / (variance + threshold);
}
