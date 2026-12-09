/** Native kaydırmayı düğme ve klavyeyle eşler. Odak, yalnız görünen slayta girebilir. */
export function karuselBaslat(
  ray: HTMLElement,
  slaytlar: HTMLElement[],
  guncelle: (aktif: number) => void,
) {
  let aktif = 0;
  let genislik = ray.clientWidth;

  const yuksekligiGuncelle = () => {
    // offsetHeight ölçeksiz CSS pikseli verir (html zoom altında getBoundingClientRect küçük döner ve banner kırpılıyordu)
    const yukseklik = Math.ceil(slaytlar[aktif]?.offsetHeight ?? 0);
    if (yukseklik) ray.style.setProperty('--karusel-yukseklik', `${yukseklik}px`);
  };

  const secimiGuncelle = (sira: number) => {
    aktif = sira;
    slaytlar.forEach((slayt, i) => {
      if (i !== aktif && slayt.contains(document.activeElement)) ray.focus({ preventScroll: true });
      slayt.inert = i !== aktif;
    });
    yuksekligiGuncelle();
    guncelle(aktif);
  };

  const git = (sira: number) => {
    const hedef = (sira + slaytlar.length) % slaytlar.length;
    ray.scrollTo({ left: hedef * ray.clientWidth, behavior: 'instant' });
    secimiGuncelle(hedef);
  };

  ray.addEventListener('scroll', () => {
    if (!ray.clientWidth) return;
    const sira = Math.min(slaytlar.length - 1, Math.max(0, Math.round(ray.scrollLeft / ray.clientWidth)));
    if (sira !== aktif) secimiGuncelle(sira);
  }, { passive: true });

  ray.addEventListener('keydown', (e) => {
    if (e.target !== ray || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    git(aktif + (e.key === 'ArrowLeft' ? -1 : 1));
  });

  const boyutlar = new ResizeObserver(() => {
    if (ray.clientWidth !== genislik) {
      genislik = ray.clientWidth;
      ray.scrollTo({ left: aktif * genislik, behavior: 'instant' });
    }
    yuksekligiGuncelle();
  });
  boyutlar.observe(ray);
  slaytlar.forEach((slayt) => boyutlar.observe(slayt));

  secimiGuncelle(0);
  return { git, ilerle: (yon: number) => git(aktif + yon) };
}
