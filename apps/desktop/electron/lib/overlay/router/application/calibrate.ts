/** Softmax of `logits / temperature`, numerically stable. */
export function calibratedProbabilities(logits: ArrayLike<number>, temperature: number): number[] {
  const t = temperature > 0 ? temperature : 1
  let max = -Infinity
  for (let i = 0; i < logits.length; i++) max = Math.max(max, logits[i] / t)
  const exps = Array.from({ length: logits.length }, (_, i) => Math.exp(logits[i] / t - max))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((e) => e / sum)
}
