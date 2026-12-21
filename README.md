# MediaFavorites

BetterDiscord eklentisi (v1.5.0) — yapımcı: **redast**

Discord'un GIF favori limitini kaldırır, favorilenen medyaları otomatik olarak diske kaydeder ve sekmeli bir favori paneli ekler.

## Kurulum

1. Windows için Discord masaüstü uygulaması ve [BetterDiscord](https://betterdiscord.app) kurulu olmalı.
2. `MediaFavorites.plugin.js` dosyasını indir ve şu klasöre kopyala:
   `%AppData%\BetterDiscord\plugins`
3. Discord'u aç → BetterDiscord Ayarlar → Plugins → **MediaFavorites**'ı etkinleştir.
4. `Ctrl+R` ile yenile.

## Özellikler

- **Sınırsız GIF favorisi**: Discord'un GIF favori limiti kaldırılır, favoriler otomatik senkronize edilir.
- **Otomatik kaydetme**: Favorilenen GIF / video / resim / sesler `Belgeler\Favorites` altına kaydedilir (`Gifs`, `Videos`, `Images`, `Sounds`, `Other`). Boyut limiti ayarlanabilir.
- **Sekmeli favori paneli**: GIFs / Videos / Images / Sounds / Other, arama ve 7 sıralama modu (yeniden eskiye, isim, boyut, tür...).
- **Beste kutusu ★ butonu**: Composer'daki yıldız butonuyla favori paneli açılır; kartlara tıklayınca sohbete gönderilir (yanıt veriyorsan yanıt olarak gider), sağ tık menüsü vardır (gönder, kopyala, ad değiştir, indir, dosyayı aç, klasörde göster, kaldır).
- **GIF'ler gerçek GIF olarak gider**: Favori GIF'ler sohbete gönderilirken Discord'un kendi GIF picker'ı gibi davranılır (mp4 linki olarak değil).
- **Yedekleme**: Ayarlar bölümündeki *Backup & Restore* ile tüm ayarlar + favori listesi (isimler, sıralama, sekmeler dahil; medya dosyaları hariç) tek JSON'a aktarılır. Otomatik yedek `Belgeler\Favorites\MediaFavorites-Backup.json` dosyasına yazılır; plugin/ayarlar silinirse açılışta otomatik geri yüklenir, diskteki dosyalar yeniden kullanılır, eksikler otomatik indirilir.
- **Hesap güvenliği**: Discord hesabı değiştirildiğinde favori kütüphanesi bozulmaz (senkron, favorilerin sahibi hesaba kilitlenir).

## Veri konumları

| Ne | Nerede |
| --- | --- |
| Kaydedilen medyalar | `Belgeler\Favorites\{Gifs,Videos,Images,Sounds,Other}` |
| Otomatik yedek | `Belgeler\Favorites\MediaFavorites-Backup.json` |
| Eklenti ayarları | `%AppData%\BetterDiscord\plugins\MediaFavorites.config.json` |

## Notlar

- Bu eklenti resmi bir Discord/BetterDiscord eklentisi değildir; kendi sorumluluğunuzda kullanın.
- Bazı antivirüsler (ör. Windows Defender `Trojan:Script/Wacatac.H!ml`) BetterDiscord eklentilerini dosya yazma + ağ erişimi + Discord'a kod enjeksiyonu davranışları nedeniyle sezgisel olarak yanlış işaretleyebilir. Dosyayı yalnızca güvendiğiniz kaynaktan indirin.
- Discord arayüz güncellemeleri bazı özellikleri (özellikle GIF seçici içindeki gömülü panel) geçici olarak etkileyebilir; beste kutusu ★ butonu, panel ve yönetim penceresi bu durumdan daha az etkilenir.

---

### English (brief)

MediaFavorites is a BetterDiscord plugin (by **redast**) that removes Discord's GIF favorites limit, auto-saves favorited media to `Documents\Favorites`, adds a tabbed favorites panel with search/sort/context menu, sends GIFs as real GIFs, and includes a full backup & restore system (settings + favorites list, without media files). Install: copy `MediaFavorites.plugin.js` to `%AppData%\BetterDiscord\plugins`, enable it in BetterDiscord settings and press `Ctrl+R`.
