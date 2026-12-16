/** Sütun tercihleri tarayıcıya aittir. Kayıtlı görünüm yalnız aynı listenin izinli GET alanlarını taşır. */
type Ayar = { odak: boolean; gizli: string[] };
type Kayit = Ayar & { ad: string; sorgu: string };
const alanlar = ['durum','kanal','baslangic','bitis','sira','adet','filtre','kategori','boyut'];
const sorgu = (ham: string) => new URLSearchParams([...new URLSearchParams(ham)].filter(([k]) => alanlar.includes(k))).toString();

function baslat(kok: HTMLElement) {
  const ana = kok.closest('main')!;
  const modal = kok.querySelector('dialog')!;
  const form = modal.querySelector('form')!;
  const ad = form.querySelector('input')!;
  const liste = modal.querySelector('ul')!;
  const mesaj = modal.querySelector('[role="status"]')!;
  const secimler = [...modal.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const odak = modal.querySelector<HTMLInputElement>('[value="odak"]')!;
  const standart = modal.querySelector<HTMLInputElement>('[value="standart"]')!;
  const ozet = ana.querySelector<HTMLDetailsElement>('[data-liste-ozet]')!;
  const alan = 'al-lulu:liste:1:' + kok.dataset.listeTercih;
  const yaz = (ek: string, deger: unknown) => {
    try { localStorage.setItem(alan+ek, JSON.stringify(deger)); return true; }
    catch { mesaj.textContent = 'Tarayıcı kayda izin vermedi. Seçimler yalnız bu sayfada geçerli.'; return false; }
  };
  const oku = (ek: string) => {
    try { return JSON.parse(localStorage.getItem(alan+ek) ?? 'null'); } catch { return null; }
  };
  const ayar = (): Ayar => ({ odak: odak.checked, gizli: secimler.filter(x => !x.checked).map(x => x.value) });
  const uygula = (a: Ayar) => {
    odak.checked = a.odak;
    standart.checked = !a.odak;
    ozet.open = !a.odak;
    ana.classList.toggle('liste-odak', a.odak);
    for (const x of secimler) {
      x.checked = !a.gizli.includes(x.value);
      ana.querySelectorAll('[data-sutun="' + x.value + '"]').forEach(el => el.classList.toggle('sutun-kapali', !x.checked));
    }
  };
  const gecerli = (a: Ayar) => typeof a?.odak === 'boolean' && Array.isArray(a.gizli);
  const eski = oku('');
  if (gecerli(eski)) uygula(eski);
  modal.addEventListener('change', (e) => {
    if (e.target === odak || e.target === standart) {
      const az = kok.dataset.listeTercih === 'siparisler' ? ['tarih','kargo'] : ['sku','maliyet'];
      for (const x of secimler) x.checked = !odak.checked || !az.includes(x.value);
    }
    uygula(ayar());
    yaz('', ayar());
  });
  const ham = oku(':kayit');
  let kayitlar: Kayit[] = Array.isArray(ham) ? ham.filter(k => gecerli(k) && typeof k.ad === 'string' && typeof k.sorgu === 'string') : [];
  const ciz = () => {
    liste.replaceChildren();
    if (!kayitlar.length) liste.textContent = 'Henüz görünüm kaydetmediniz.';
    for (const k of kayitlar) {
      const satir = document.createElement('li');
      const ac = document.createElement('button');
      ac.type = 'button'; ac.className = 'y-link'; ac.textContent = k.ad;
      ac.onclick = () => {
        if (yaz('', { odak:k.odak, gizli:k.gizli })) location.assign(location.pathname + '?' + sorgu(k.sorgu));
      };
      const sil = document.createElement('button');
      sil.type = 'button'; sil.className = 'y-link y-link--tehlike'; sil.textContent = 'Sil';
      sil.setAttribute('aria-label', k.ad + ' görünümünü sil');
      sil.onclick = () => {
        const kalan = kayitlar.filter(d => d !== k);
        if (yaz(':kayit', kalan)) { kayitlar = kalan; ciz(); mesaj.textContent = 'Görünüm silindi.'; }
      };
      satir.append(ac, sil);
      liste.append(satir);
    }
  };
  ciz();
  kok.querySelector('[data-tercih-ac]')!.addEventListener('click', () => modal.showModal());
  kok.querySelectorAll('[data-tercih-kapat]').forEach(x => x.addEventListener('click', () => modal.close()));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const isim = ad.value.trim();
    if (!isim || kayitlar.some(k => k.ad.toLocaleLowerCase('tr') === isim.toLocaleLowerCase('tr'))) {
      mesaj.textContent = 'Benzersiz bir görünüm adı girin.'; ad.focus(); return;
    }
    const yeni = [...kayitlar, { ...ayar(), ad: isim, sorgu: sorgu(location.search) }];
    if (yaz(':kayit', yeni)) { kayitlar = yeni; ciz(); ad.value = ''; mesaj.textContent = 'Görünüm kaydedildi.'; }
  });
}
document.querySelectorAll<HTMLElement>('[data-liste-tercih]').forEach(baslat);