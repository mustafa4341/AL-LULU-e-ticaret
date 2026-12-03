/** T.C. kimlik ve vergi kimlik numarası kontrol haneleri (fatura taslağı ve kargo firmaları tablosu kullanır) */
const rakam = (s?: string) => (s ?? '').replace(/\s+/g, '');

/** T.C. kimlik numarası kontrol haneleri */
export function tcknGecerli(t?: string): boolean {
  const s = rakam(t);
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  const tek = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const cift = d[1]! + d[3]! + d[5]! + d[7]!;
  if ((((tek * 7 - cift) % 10) + 10) % 10 !== d[9]) return false;
  return d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

/** Vergi kimlik numarası (10 hane) kontrol hanesi */
export function vknGecerli(v?: string): boolean {
  const s = rakam(v);
  if (!/^\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  let toplam = 0;
  for (let i = 0; i < 9; i++) {
    const t = (d[i]! + 9 - i) % 10;
    let x = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && x === 0) x = 9;
    toplam += x;
  }
  return (10 - (toplam % 10)) % 10 === d[9];
}

