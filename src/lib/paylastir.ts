/** Toplamı ağırlıklara göre kuruş kaybetmeden dağıtır (en büyük kalan yöntemi); işaretli tutarı da destekler. */
export function paylastir(toplam: number, agirliklar: number[]): number[] {
  if (!agirliklar.length) return [];
  const t = agirliklar.reduce((a, b) => a + Math.max(0, b), 0);
  const w = t > 0 ? agirliklar.map((x) => Math.max(0, x) / t) : agirliklar.map(() => 1 / agirliklar.length);
  const mutlak = Math.abs(toplam);
  const ham = w.map((x) => x * mutlak);
  const taban = ham.map(Math.floor);
  let kalan = mutlak - taban.reduce((a, b) => a + b, 0);
  const sira = ham.map((x, i) => [x - taban[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (let j = 0; kalan > 0; j = (j + 1) % sira.length, kalan--) taban[sira[j]![1]]!++;
  return toplam < 0 ? taban.map((x) => -x) : taban;
}
