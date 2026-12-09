/**
 * Vitrin/panel ölçeği (QA-07, 10.12.2026): <html> üzerindeki CSS zoom (vitrin .87, panel .85/.9).
 * getBoundingClientRect ekrandaki (ölçeklenmiş) pikseli verir; style'a ya da scrollTo'ya yazılan değerler yeniden ölçeklenir.
 * Ölçümden yazmaya giden her değer bu katsayıya bölünür (offset* ve scroll* zaten ölçeksiz CSS pikselidir).
 */
export const olcek = (): number => {
  const z = parseFloat(getComputedStyle(document.documentElement).zoom);
  return Number.isFinite(z) && z > 0 ? z : 1;
};
