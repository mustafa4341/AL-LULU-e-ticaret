/**
 * Kesilmiş faturanın panelde görünen aşaması ve sipariş bazlı GİB işlem zaman çizelgesi (GIB-FATURA-UX + Paket B · PB-03).
 * "Kanal kabul etti" ile "pakette görüldü" ayrı durumlardır; kabul, teslim sayılmaz.
 * Ek manuel fatura onay aşaması eklemez; canlı eklenti bağlantısı teknik olarak ölçülemiyorsa "aktif" göstermez.
 */
import type { FaturaKaydi, Finans } from './finans';
import type { FaturaAdayi } from './faturaMerkezi';

export type FaturaAsamaKodu = 'iptal' | 'arsiv' | 'bekliyor' | 'isleniyor' | 'kontrol' | 'dogrulandi' | 'eposta' | 'elle' | 'kayitli' | 'deneme' | 'belirsiz' | 'duzeltme';
export type FaturaAsamasi = { kod: FaturaAsamaKodu; ad: string; renk: 'yesil' | 'mavi' | 'turuncu' | 'kirmizi' | 'gri'; aciklama: string };

const A = (kod: FaturaAsamaKodu, ad: string, renk: FaturaAsamasi['renk'], aciklama: string): FaturaAsamasi => ({ kod, ad, renk, aciklama });

export function faturaAsamasi(f: Pick<FaturaKaydi, 'kanal' | 'iptal' | 'iletim' | 'ek' | 'belge'>): FaturaAsamasi {
  const { durum, sonuc } = f.iletim;
  if (f.iptal) return A('iptal', 'İptal edildi', 'gri', 'Paneldeki kayıt iptal. GİB’deki resmî iptal ayrıca yapılır.');
  if (sonuc === 'isleniyor') return A('isleniyor', 'Kanal yanıtı bekleniyor', 'mavi', 'Gönderim sürüyor. Belgeyi yeniden göndermeyin.');
  if (durum === 'gonderildi') {
    if (sonuc === 'kanal') return A('dogrulandi', 'Doğrulandı', 'yesil', 'Fatura kanalın paketinde görünüyor.');
    if (f.kanal === 'web') return A('eposta', 'E-posta gönderildi', 'yesil', 'Müşterinin belgeyi açtığı doğrulanamaz.');
    if (sonuc === 'kabul') return A('kontrol', 'İletildi, kontrol bekliyor', 'mavi', 'Kanal kabul etti. Paket üzerinde henüz doğrulanamadı.');
    return A('kontrol', 'İletildi', 'yesil', 'Eski kayıt: pakette görünüp görünmediği kaydedilmemiş.');
  }
  if (durum === 'elle') return A('elle', 'Elle iletildi', 'yesil', 'Yüklediğinizi siz işaretlediniz.');
  if (durum === 'yok') return A('kayitli', 'Kaydedildi', 'gri', 'Bu fatura için iletim gerekmiyor.');
  if (durum === 'hata') {
    if (sonuc === 'gecici') return A('deneme', 'Sonraki deneme bekleniyor', 'turuncu', 'Geçici kesinti. Kendiliğinden yeniden denenir.');
    if (sonuc === 'kalici') return A('duzeltme', 'Düzenleme gerekiyor', 'kirmizi', 'Kanal isteği reddetti. Kaydı düzeltin.');
    return A('belirsiz', 'Doğrulanamadı', 'kirmizi', 'Sonuç bilinmiyor. Yeniden göndermeden önce kanaldaki paketi kontrol edin.');
  }
  if (!f.ek && !f.belge) return A('arsiv', 'Arşiv eksik', 'turuncu', 'İmzalı belge panele yüklenmedi; iletim başlamaz.');
  return A('bekliyor', 'İletim bekliyor', 'turuncu', 'Belge hazır, kanala gönderilecek.');
}

export type FaturaZamanAdimDurumu = 'tamam' | 'aktif' | 'uyari' | 'sorun' | 'bekliyor';
export type FaturaZamanAdimi = {
  kod: 'dogrulama' | 'gib-taslak' | 'arsiv' | 'iletim' | 'kanal-dogrulama';
  baslik: string;
  durum: FaturaZamanAdimDurumu;
  durumEtiketi: string;
  detay: string;
  tarih?: string;
};

/**
 * Tek sipariş için 5 aşamalı GİB ve kanal fatura zaman çizelgesi (PB-03).
 * Belgeyi arşivlemek, imzayı kaydetmek, pazaryerine iletmek ve pazaryerinin kabul/doğrulaması ayrı aşamalardır.
 */
export function faturaZamanCizelgesi(aday: Pick<FaturaAdayi, 'kanal' | 'tarih' | 'fatura' | 'taslak'>): FaturaZamanAdimi[] {
  const f = aday.fatura;
  const gib = aday.taslak.kayit?.gib;
  const engelSayisi = aday.taslak.kontroller.filter((k) => k.seviye === 'engel').length;
  const eskiTaslak = !!gib && (gib.durum === 'taslak' || gib.durum === 'mevcut') && gib.ozet !== aday.taslak.ozet;

  // 1. Sipariş bilgileri doğrulandı
  const adim1: FaturaZamanAdimi = f || engelSayisi === 0
    ? {
        kod: 'dogrulama',
        baslik: 'Sipariş bilgileri doğrulandı',
        durum: 'tamam',
        durumEtiketi: 'Tamam',
        detay: 'Alıcı, ürün satırları, tutar ve KDV kontrol edildi.',
        tarih: aday.tarih,
      }
    : {
        kod: 'dogrulama',
        baslik: 'Sipariş bilgileri doğrulandı',
        durum: 'sorun',
        durumEtiketi: `${engelSayisi} eksik`,
        detay: 'Eksik veya çelişkili bilgi tamamlanmadan GİB’e aktarım açılmaz.',
      };

  // 2. GİB taslağı oluşturuldu
  const adim2: FaturaZamanAdimi = f
    ? {
        kod: 'gib-taslak',
        baslik: 'GİB taslağı ve belge no',
        durum: 'tamam',
        durumEtiketi: f.no,
        detay: f.ettn ? `Belge kaydedildi (ETTN ${f.ettn.slice(0, 12)}…).` : 'Fatura kaydı oluşturuldu.',
        tarih: gib?.tarih ?? f.olusturma,
      }
    : gib?.durum === 'belirsiz'
      ? {
          kod: 'gib-taslak',
          baslik: 'GİB taslağı',
          durum: 'sorun',
          durumEtiketi: 'Belirsiz',
          detay: 'Aktarım sonucu belirsiz. Yeniden göndermeden önce GİB portalında kontrol edin.',
          tarih: gib.tarih,
        }
      : eskiTaslak
        ? {
            kod: 'gib-taslak',
            baslik: 'GİB taslağı',
            durum: 'sorun',
            durumEtiketi: 'Eski taslak',
            detay: 'Sipariş içeriği değişti. Portaldaki taslağı imzalamadan silip yeniden aktarın.',
            tarih: gib?.tarih,
          }
        : gib?.durum === 'taslak' || gib?.durum === 'mevcut'
          ? {
              kod: 'gib-taslak',
              baslik: 'GİB taslağı oluşturuldu',
              durum: 'tamam',
              durumEtiketi: gib.belgeNo ?? 'Portalda hazır',
              detay: 'Taslak GİB portalında hazır; SMS imzası sizde.',
              tarih: gib.tarih,
            }
          : gib?.durum === 'gonderiliyor'
            ? {
                kod: 'gib-taslak',
                baslik: 'GİB taslağı',
                durum: 'aktif',
                durumEtiketi: 'Gönderiliyor',
                detay: 'Eklenti aktarımı başlatıldı. Mükerrer taslak için önce portalı kontrol edin.',
                tarih: gib.tarih,
              }
            : {
                kod: 'gib-taslak',
                baslik: 'GİB taslağı',
                durum: engelSayisi === 0 ? 'aktif' : 'bekliyor',
                durumEtiketi: engelSayisi === 0 ? 'Aktarıma hazır' : 'Bekliyor',
                detay: engelSayisi === 0 ? 'Tek tıkla GİB’e aktarılabilir (ek manuel onay gerekmez).' : 'Önce sipariş bilgileri tamamlanır.',
              };

  // 3. İmzalı belge arşivi
  const adim3: FaturaZamanAdimi = !f
    ? {
        kod: 'arsiv',
        baslik: 'İmzalı belge arşivi',
        durum: 'bekliyor',
        durumEtiketi: 'Bekliyor',
        detay: 'GİB’de imzalandıktan sonra XML/ZIP veya PDF arşivlenir.',
      }
    : f.iptal
      ? {
          kod: 'arsiv',
          baslik: 'İmzalı belge arşivi',
          durum: 'uyari',
          durumEtiketi: 'İptal kaydı',
          detay: 'Fatura kaydı iptal işaretlendi; arşiv izi silinmez.',
          tarih: f.iptalTarihi,
        }
      : f.belge && f.ek
        ? {
            kod: 'arsiv',
            baslik: 'İmzalı belge arşivi',
            durum: 'tamam',
            durumEtiketi: 'XML + PDF arşivde',
            detay: 'GİB XML belgesi doğrulandı ve PDF/görüntü arşivlendi.',
            tarih: f.belge.dogrulama,
          }
        : f.belge || f.ek
          ? {
              kod: 'arsiv',
              baslik: 'İmzalı belge arşivi',
              durum: 'tamam',
              durumEtiketi: f.belge ? 'GİB XML arşivde' : 'PDF arşivde',
              detay: f.belge ? 'UBL-TR XML siparişle doğrulandı.' : 'Fatura PDF/görsel dosyası arşivde.',
              tarih: f.belge?.dogrulama ?? f.olusturma,
            }
          : {
              kod: 'arsiv',
              baslik: 'İmzalı belge arşivi',
              durum: 'uyari',
              durumEtiketi: 'Dosya eksik',
              detay: 'Fatura numarası kayıtlı ancak imzalı XML/PDF arşive yüklenmedi.',
              tarih: f.olusturma,
            };

  // 4. Pazaryerine / müşteriye iletildi
  const asama = f ? faturaAsamasi(f) : undefined;
  const kanalEtiketi = aday.kanal === 'web' ? 'Müşteriye iletim' : 'Pazaryerine iletim';
  const adim4: FaturaZamanAdimi = !f || !asama
    ? {
        kod: 'iletim',
        baslik: kanalEtiketi,
        durum: 'bekliyor',
        durumEtiketi: 'Bekliyor',
        detay: 'Belge arşivlenince iletim adımı başlar.',
      }
    : f.iptal
      ? {
          kod: 'iletim',
          baslik: kanalEtiketi,
          durum: 'bekliyor',
          durumEtiketi: 'İptal edildi',
          detay: 'İptal edilen fatura iletilmez.',
        }
      : asama.kod === 'dogrulandi' || asama.kod === 'kontrol' || asama.kod === 'eposta' || asama.kod === 'elle' || asama.kod === 'kayitli'
        ? {
            kod: 'iletim',
            baslik: kanalEtiketi,
            durum: 'tamam',
            durumEtiketi: asama.kod === 'elle' ? 'Elle iletildi' : asama.kod === 'eposta' ? 'E-posta gitti' : 'İletildi',
            detay: f.iletim.mesaj ?? asama.aciklama,
            tarih: f.iletim.tarih,
          }
        : asama.kod === 'isleniyor'
          ? {
              kod: 'iletim',
              baslik: kanalEtiketi,
              durum: 'aktif',
              durumEtiketi: 'Yanıt bekleniyor',
              detay: 'Aktarım isteği sürüyor; mükerrer gönderim için tekrar basmayın.',
              tarih: f.iletim.tarih,
            }
          : asama.kod === 'deneme' || asama.kod === 'duzeltme' || asama.kod === 'belirsiz'
            ? {
                kod: 'iletim',
                baslik: kanalEtiketi,
                durum: 'sorun',
                durumEtiketi: asama.ad,
                detay: f.iletim.mesaj ?? asama.aciklama,
                tarih: f.iletim.tarih,
              }
            : {
                kod: 'iletim',
                baslik: kanalEtiketi,
                durum: asama.kod === 'arsiv' ? 'uyari' : 'aktif',
                durumEtiketi: asama.ad,
                detay: asama.aciklama,
              };

  // 5. Kanal doğrulaması (kabul ≠ pakette teyit!)
  const adim5: FaturaZamanAdimi = !f || !asama || f.iptal
    ? {
        kod: 'kanal-dogrulama',
        baslik: 'Kanal doğrulaması',
        durum: 'bekliyor',
        durumEtiketi: 'Bekliyor',
        detay: aday.kanal === 'web'
          ? 'Müşteri e-posta teslimi sonrasında tamamlanır.'
          : 'Pazaryerinin faturayı paket üzerinde kabul edip göstermesi ayrıca doğrulanır.',
      }
    : asama.kod === 'dogrulandi'
      ? {
          kod: 'kanal-dogrulama',
          baslik: 'Kanal doğrulaması',
          durum: 'tamam',
          durumEtiketi: 'Pakette doğrulandı',
          detay: 'Fatura kanalın sipariş/paket kaydında doğrulandı.',
          tarih: f.iletim.tarih,
        }
      : asama.kod === 'elle' || asama.kod === 'kayitli'
        ? {
            kod: 'kanal-dogrulama',
            baslik: 'Kanal doğrulaması',
            durum: 'tamam',
            durumEtiketi: asama.kod === 'elle' ? 'Elle onaylandı' : 'Gerekmiyor',
            detay: asama.aciklama,
            tarih: f.iletim.tarih,
          }
        : asama.kod === 'eposta'
          ? {
              kod: 'kanal-dogrulama',
              baslik: 'Müşteri teslimi',
              durum: 'uyari',
              durumEtiketi: 'Açılma ölçülemez',
              detay: 'E-posta sunucuya iletildi; müşterinin belgeyi açtığı teknik olarak doğrulanamaz.',
              tarih: f.iletim.tarih,
            }
          : asama.kod === 'kontrol'
            ? {
                kod: 'kanal-dogrulama',
                baslik: 'Kanal doğrulaması',
                durum: 'aktif',
                durumEtiketi: 'Sonuç bekleniyor',
                detay: f.iletim.sonuc === 'kabul'
                  ? 'Kanal isteği kabul etti ancak pakette göründüğü henüz teyit edilmedi. “Kanal durumunu kontrol et” ile sorgulayın.'
                  : 'Eski kayıt: pakette göründüğü kayda geçmemiş.',
                tarih: f.iletim.tarih,
              }
            : asama.kod === 'belirsiz' || asama.kod === 'duzeltme' || asama.kod === 'deneme'
              ? {
                  kod: 'kanal-dogrulama',
                  baslik: 'Kanal doğrulaması',
                  durum: 'sorun',
                  durumEtiketi: 'Kontrol gerekli',
                  detay: asama.kod === 'belirsiz'
                    ? 'Önce satıcı panelindeki pakette faturanın yüklenip yüklenmediğini doğrulayın; sonra güvenli tekrar deneyin.'
                    : asama.aciklama,
                }
              : {
                  kod: 'kanal-dogrulama',
                  baslik: 'Kanal doğrulaması',
                  durum: 'bekliyor',
                  durumEtiketi: 'Bekliyor',
                  detay: 'İletim tamamlandıktan sonra kanal teyidi yapılır.',
                };

  return [adim1, adim2, adim3, adim4, adim5];
}

export type GibAsistanOzeti = {
  sonIslemTarihi?: string;
  sonIslemTuru?: string;
  bekleyenGib: number;
  bekleyenIletim: number;
  hataliVeyaBelirsiz: number;
  arsivliToplam: number;
};

/**
 * GİB fatura asistanı üst şeridi için gerçek kayıtlardan türetilmiş özet (PB-03).
 * Canlı eklenti durumunu sunucuda uydurmaz; yalnız veritabanındaki son doğrulanmış işlem zamanını ve belge sayılarını döner.
 */
export function gibAsistanOzeti(
  finans: Pick<Finans, 'faturalar' | 'faturaTaslaklari'>,
  sayilar: { onayli: number; iletilecek: number; hata: number; gibAcik: number },
): GibAsistanOzeti {
  const olaylar: { tarih: string; tur: string }[] = [];

  for (const f of finans.faturalar) {
    if (f.iptal) continue;
    if (f.belge?.dogrulama) olaylar.push({ tarih: f.belge.dogrulama, tur: `GİB XML doğrulandı (${f.no})` });
    else if (f.ek && f.olusturma) olaylar.push({ tarih: f.olusturma, tur: `Belge arşivlendi (${f.no})` });
    if (f.iletim.tarih && (f.iletim.durum === 'gonderildi' || f.iletim.durum === 'elle')) {
      olaylar.push({ tarih: f.iletim.tarih, tur: `${f.iletim.sonuc === 'kanal' ? 'Kanalda doğrulandı' : 'İletildi'} (${f.no})` });
    }
  }
  for (const t of finans.faturaTaslaklari) {
    if (t.gib?.tarih && (t.gib.durum === 'taslak' || t.gib.durum === 'mevcut')) {
      olaylar.push({ tarih: t.gib.tarih, tur: `GİB taslağı oluştu${t.gib.belgeNo ? ` (${t.gib.belgeNo})` : ''}` });
    }
  }

  olaylar.sort((a, b) => Date.parse(b.tarih) - Date.parse(a.tarih));
  const son = olaylar[0];

  return {
    sonIslemTarihi: son?.tarih,
    sonIslemTuru: son?.tur,
    bekleyenGib: sayilar.onayli,
    bekleyenIletim: sayilar.iletilecek,
    hataliVeyaBelirsiz: sayilar.hata + sayilar.gibAcik,
    arsivliToplam: finans.faturalar.filter((f) => !f.iptal && (f.belge || f.ek)).length,
  };
}
