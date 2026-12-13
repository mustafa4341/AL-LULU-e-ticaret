/**
 * Tasarım testinde Trendyol ve Hepsiburada'nın adreslerini taklit eder (node --import ile yüklenir).
 * Yerel adresler dışındaki HER istek burada durur: kanallar sentetik yanıt alır, kalan adresler hata verir; dışarıya hiçbir istek çıkmaz.
 * Sorular ve iade talepleri sentetiktir; ürün ve sipariş numaraları sanal panelin ürettiği örnek siparişlerden gelir.
 */
import fs from 'node:fs';

const ornek = JSON.parse(fs.readFileSync(process.env.TASARIM_KANAL_ORNEK, 'utf8'));
const SAAT = 3600_000, GUN = 24 * SAAT, simdi = Date.now();
const iso = (t) => new Date(t).toISOString();
const ty = ornek.filter((x) => x.kanal === 'trendyol'), hb = ornek.filter((x) => x.kanal === 'hepsiburada');

const SORU = ['Buhar aparatı bu modele uyumlu mu?', 'İndüksiyon ocakta kullanabilir miyim?', 'Yedek contasını da satıyor musunuz?', 'Cam kapak fırında kullanılır mı?', '4,5 litre ile 6 litre arasında sadece hacim farkı mı var?', 'Ürünün garanti süresi ne kadar?', 'Bugün sipariş versem ne zaman kargoya verilir?'];
const tySorulari = SORU.slice(0, 4).map((text, i) => ({ id: 7000001 + i, productName: ty[i * 3].urun, text, creationDate: simdi - [2, 7, 22, 31][i] * SAAT, status: 'WAITING_FOR_ANSWER', showUserName: true, userName: ['Z*** D***', 'M*** K***', 'E*** S***', 'A*** T***'][i], webUrl: 'https://www.trendyol.com/' }));
const hbSorusu = (i, text, saat, cevap) => ({
  issueNumber: 8100 + i, number: 8100 + i, id: 8100 + i, createdAt: iso(simdi - saat * SAAT), expireDate: iso(simdi + (48 - saat) * SAAT), subject: { description: ['Ürün özellikleri', 'Garanti', 'Kargo ve teslimat'][i % 3] },
  lastContent: text, orderNumber: i % 2 ? hb[i].siparisNo : undefined, product: { name: hb[i * 2].urun, sku: 'HBV' + i, stockCode: hb[i * 2].kod },
  conversations: [{ from: 'Customer', content: text, createdAt: iso(simdi - saat * SAAT) }, ...(cevap ? [{ from: 'Merchant', content: cevap, createdAt: iso(simdi - (saat - 2) * SAAT) }] : [])],
});
const hbBekleyen = SORU.slice(4).map((m, i) => hbSorusu(i, m, [4, 15, 26][i]));
const hbGecmis = [hbSorusu(3, 'Kutusunda kullanım kılavuzu var mı?', 60, 'Merhaba, evet; Türkçe kullanım kılavuzu ve garanti belgesi kutudadır. İyi günler dileriz.'), hbSorusu(4, 'Bulaşık makinesinde yıkanır mı?', 80, 'Merhaba, tencere gövdesi bulaşık makinesinde yıkanabilir; kapağın elde yıkanmasını öneririz.')];

const tyIade = (i, durum, sebep, not, gun) => ({
  id: 'clm-' + i, orderNumber: ty[i].siparisNo, claimDate: simdi - gun * GUN, customerFirstName: ty[i].musteri.split(' ')[0], customerLastName: ty[i].musteri.split(' ')[1] ?? '', cargoProviderName: 'DHL eCommerce', cargoTrackingNumber: '72800' + i, orderShipmentPackageId: ty[i].paketNo,
  items: [{ orderLine: { productName: ty[i].urun, barcode: ty[i].kod, price: ty[i].tutar }, claimItems: [{ id: 'ci-' + i, customerClaimItemReason: { name: sebep }, customerNote: not, claimItemStatus: { name: durum }, autoAccepted: false }] }],
});
const tyIadeleri = [tyIade(20, 'WaitingInAction', 'Kusurlu ürün gönderildi', 'Kapağın kulpu çizik geldi.', 2), tyIade(24, 'Created', 'Vazgeçtim', '', 1), tyIade(31, 'Accepted', 'Beklentimi karşılamadı', '', 9), tyIade(37, 'Rejected', 'Yanlış sipariş verdim', 'Kullanılmış ürün', 15)];
const hbTalep = (i, status, claimType, reason, explanation, gun) => ({
  number: 'TLP-9' + i, status, claimType, reason, explanation, claimDate: iso(simdi - gun * GUN), quantity: 1, orderNumber: hb[i].siparisNo, customerName: hb[i].musteri, merchantSku: hb[i].kod, productName: hb[i].urun, price: hb[i].tutar, totalPrice: hb[i].tutar,
  awaitingActionExpireDate: iso(simdi + 30 * SAAT),
});
const hbTalepleri = [hbTalep(12, 'AwaitingAction', 'Return', 'ProductIsDamaged', 'Tabanında çizik var.', 1), hbTalep(15, 'AwaitingPreApproval', 'MissingPart', 'MissingProduct', 'Düdük parçası kutudan çıkmadı.', 2), hbTalep(18, 'Refunded', 'Return', 'ChangedMindOrUnlikedIt', '', 12), hbTalep(22, 'InDispute', 'Return', 'WrongProduct', '', 6)];

const yanit = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (girdi, ayar) => {
  const u = new URL(typeof girdi === 'string' || girdi instanceof URL ? girdi : girdi.url);
  if (['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || !/^https?:$/.test(u.protocol)) return gercekFetch(girdi, ayar);
  const tySunucu = u.hostname.endsWith('trendyol.com'), hbSunucu = u.hostname.endsWith('hepsiburada.com');
  if (!tySunucu && !hbSunucu) throw new TypeError('fetch failed (tasarım test kopyası: dış adres kapalı)');
  if (tySunucu) {
    if (u.pathname.includes('/questions/filter')) return yanit({ content: tySorulari, totalPages: 1 });
    if (u.pathname.endsWith('/claims')) { const [b, s] = [Number(u.searchParams.get('startDate')), Number(u.searchParams.get('endDate'))]; return yanit({ content: tyIadeleri.filter((x) => x.claimDate >= b && x.claimDate < s), totalPages: 1 }); }
    return yanit({ content: [], totalPages: 0, totalElements: 0 });
  }
  if (u.pathname.includes('/issues')) return yanit({ data: u.searchParams.getAll('status').length > 1 ? [...hbBekleyen, ...hbGecmis] : hbBekleyen, totalPageCount: 1 });
  const durum = /\/claims\/merchantId\/[^/]+\/status\/(\w+)/.exec(u.pathname)?.[1];
  if (u.pathname.includes('/claims/')) return yanit(durum ? hbTalepleri.filter((x) => x.status === durum) : hbTalepleri);
  return yanit({ items: [], totalCount: 0 });
};
