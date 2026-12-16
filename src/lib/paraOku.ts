export function paraOku(v: string) {
  const s = v.trim().replace(/\s/g, '');
  const duz = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s;
  if (!/^\d+(?:\.\d{1,2})?$/.test(duz)) throw new Error('Tutarı TL olarak girin. Örnek 249,90.');
  const tutar = Math.round(Number(duz) * 100);
  if (!Number.isSafeInteger(tutar) || tutar > 1_000_000_000_000) throw new Error('Tutar geçerli aralıkta değil.');
  return tutar;
}
