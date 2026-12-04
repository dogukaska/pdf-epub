import assert from "node:assert/strict";
import test from "node:test";
import { analyze } from "../lib/layout.js";
import { wordKey } from "../lib/turkish.js";

function line(text, y0, x0 = 50, x1 = 395, column) {
  return {
    text,
    words: text.split(" ").map(t => ({ t, c: 100, agree: true })),
    x0, x1, y0, y1: y0 + 12, h: 12, column,
  };
}

function analyzeLines(pages, score) {
  return analyze(
    pages.map(page => Array.isArray(page) ? { width: 470, height: 610, lines: page } : page),
    { coverFirst: false, score },
  ).sections.flatMap(section => section.paras);
}

const textOf = para => para.words.map(w => w.t).join(" ");
const frequencies = {
  kim: 262144, senin: 524288, kimsenin: 16384,
  yapa: 296, cağın: 40, yapacağın: 2048,
  kafası: 8192, nın: 131072, kafasının: 2048,
  öğrendik: 2048, lerine: 64, öğrendiklerine: 32,
  iki: 131072, yüz: 65536, ikiyüz: 200,
};
const score = word => frequencies[wordKey(word)] || 0;

test("dağınık sol hizaya rağmen düzyazı üç paragraf olarak akar ve satır sonunda kesilen Türkçe sözcükler birleşir", () => {
  const paragraphs = analyzeLines([[
    line("Bahçeye çıktığında etrafına baktı. Kapının önünde kim", 100, 69, 436),
    line("senin görmediği bir çiçek büyümüştü. Hava pırıl pırıldı.", 118, 49, 449),
    line("Çantasını aldı. Çatıdan inen su duvara doğru akıyordu", 136, 64, 451),
    line("ve taşların üzerindeki izleri yavaş yavaş siliyordu. Defterin", 154, 49, 426),
    line("arasında bir not, bir de eski haritanın parçası vardı.", 172, 64, 463),
    line("Haritayı çantasına koydu. Öğleden sonra burada yapa", 190, 49, 451),
    line("cağın ölçümleri yerlerini işaretleyerek kaydet, diye yazdı.", 208, 66, 429),
    line("Çocuk uzun süre sustu; söyleyeceği cümle kafası", 240, 67, 440),
    line("nın içinde kaldı. Sonra bugün okulda öğrendik", 258, 49, 449),
    line("lerine eklemek istediği soruyu defterine yazdı.", 276, 66, 311),
    line("İzmir’de ışık, Iğdır’da çığ, Gölcük’te yağmur vardı.", 308, 69, 397),
    line("Güçlü rüzgâr ve ince bir sis bütün şehir boyunca dolaştı.", 326, 49, 417),
    line("Üç kişi çıktı; öbürü sessizce yürüdü ve öyle düşündü.", 344, 49, 393),
  ]], score);
  assert.deepEqual(paragraphs.map(textOf), [
    "Bahçeye çıktığında etrafına baktı. Kapının önünde kimsenin görmediği bir çiçek büyümüştü. Hava pırıl pırıldı. Çantasını aldı. Çatıdan inen su duvara doğru akıyordu ve taşların üzerindeki izleri yavaş yavaş siliyordu. Defterin arasında bir not, bir de eski haritanın parçası vardı. Haritayı çantasına koydu. Öğleden sonra burada yapacağın ölçümleri yerlerini işaretleyerek kaydet, diye yazdı.",
    "Çocuk uzun süre sustu; söyleyeceği cümle kafasının içinde kaldı. Sonra bugün okulda öğrendiklerine eklemek istediği soruyu defterine yazdı.",
    "İzmir’de ışık, Iğdır’da çığ, Gölcük’te yağmur vardı. Güçlü rüzgâr ve ince bir sis bütün şehir boyunca dolaştı. Üç kişi çıktı; öbürü sessizce yürüdü ve öyle düşündü.",
  ]);
});

test("normal sözcük araları ve konuşan kişi değiştiğinde başlayan paragraflar korunur", () => {
  const paragraphs = analyzeLines([[
    line("Kalabalıktan ortaya çıkıp sordu: Burada kim", 100),
    line("senin kadar iyi biliyor? Karşımızda tam iki", 118),
    line("yüz kişilik bir topluluk vardı.", 136, 50, 273),
    line("— Peki, sen geliyor musun?", 170, 74, 245),
    line("— Elbette, birazdan gelirim.", 188, 74, 257),
  ]], score);
  assert.deepEqual(paragraphs.map(textOf), [
    "Kalabalıktan ortaya çıkıp sordu: Burada kim senin kadar iyi biliyor? Karşımızda tam iki yüz kişilik bir topluluk vardı.",
    "— Peki, sen geliyor musun?",
    "— Elbette, birazdan gelirim.",
  ]);
});

test("aynı paragraf sayfa değişince sürer, okunamayan sayfanın üzerinden sözcük birleştirilmez", () => {
  const first = [
    line("Burada bütün ayrıntıları bir kez daha, senin yapa", 450),
  ];
  const next = [
    line("cağın işleri de göz önünde tutarak anlatıyorum.", 100),
    line("Buradan sonra herkes kendi işine döndü.", 118),
  ];
  const continuous = analyzeLines([first, next], score);
  assert.equal(continuous.length, 1);
  assert.match(textOf(continuous[0]), /senin yapacağın işleri/);
  const joined = continuous[0].words.find(w => w.t === "yapacağın");
  assert.equal(joined.p, 1);
  assert.deepEqual(continuous[0].words.filter(w => w.p === 2).map(w => w.t).slice(0, 2), ["işleri", "de"]);

  const blank = { width: 470, height: 610, unreadable: true, lines: [] };
  const interrupted = analyzeLines([first, blank, next], score);
  assert.equal(interrupted.length, 2);
  assert.match(textOf(interrupted[0]), /senin yapa$/);
  assert.match(textOf(interrupted[1]), /^cağın işleri/);
  assert.equal(interrupted[1].words[0].p, 3);

  const hyphenated = [
    line("Burada bütün ayrıntıları bir kez daha, senin yapa-", 450),
  ];
  const withHyphen = analyzeLines([hyphenated, next], score);
  assert.equal(withHyphen[0].words.find(w => w.t === "yapacağın").p, 1);

  const pendingHyphen = analyzeLines([hyphenated, blank, next], score);
  assert.match(textOf(pendingHyphen[0]), /senin yapa-$/);
  assert.match(textOf(pendingHyphen[1]), /^cağın işleri/);
});

test("şiir dizeleri ve iki sütunun okuma sırası korunur", () => {
  const poetry = analyzeLines([[
    line("Uzak kıyılarda rüzgâr", 100, 50, 183),
    line("Gecenin ışığı", 118, 50, 141),
    line("Kuşlar dönüyor sessizce", 136, 50, 204),
  ]]);
  assert.deepEqual(poetry.map(textOf), ["Uzak kıyılarda rüzgâr", "Gecenin ışığı", "Kuşlar dönüyor sessizce"]);
  assert.deepEqual(poetry.map(p => p.cls), ["verse", "verse", "verse"]);

  const columns = analyzeLines([[
    line("İlk sütunda bir cümle", 100, 35, 205, 1),
    line("sonraki satırda devam eder.", 118, 35, 215, 1),
    line("İkinci sütun yeni bir paragraf", 100, 245, 428, 2),
    line("olarak sonda okunur.", 118, 245, 410, 2),
  ]]);
  assert.deepEqual(columns.map(textOf), [
    "İlk sütunda bir cümle sonraki satırda devam eder.",
    "İkinci sütun yeni bir paragraf olarak sonda okunur.",
  ]);
});

test("yalnız duran kapak sayfası yayınevi imzası başlık sayılmaz ve logo simgeleri temizlenir", () => {
  const large = (text, y0) => ({ ...line(text, y0), h: 28, y1: y0 + 28 });
  const pages = [
    { width: 470, height: 610, lines: [
      large("KİTAP BAŞLIĞI", 60),
      line("Çeviren: Deniz Örnek", 128),
      large("@}) yayınevi", 535),
    ] },
    { width: 470, height: 610, lines: [
      large("JENERİK BAŞLIK", 60),
      line("Burada kitap metni devam ediyor.", 130),
      line("@}) dizgesi metinde aynen kalır.", 150),
    ] },
  ];
  const { sections } = analyze(pages, { coverFirst: false });
  assert.deepEqual(sections.map(section => section.title), ["KİTAP BAŞLIĞI", "JENERİK BAŞLIK"]);
  assert.ok(sections[0].paras.some(para => textOf(para) === "yayınevi"));
  assert.ok(sections[1].paras.some(para => textOf(para).includes("@}) dizgesi")));
});

test("simge gürültüsü bölüm adı olmaz, Türkçe ve numaralı gerçek başlıklar korunur", () => {
  const makePage = title => ({ width: 470, height: 610, lines: [
    { ...line(title, 100), h: 28, y1: 128 },
    line("İçerik bu sayfada devam ediyor.", 160),
  ] });
  const { sections } = analyze([
    makePage("C# İLE PROGRAMLAMA"),
    makePage("@#} Bölüm"),
    makePage("3. Bölüm"),
  ], { coverFirst: false });
  assert.deepEqual(sections.filter(section => section.kind === "chapter").map(section => section.title),
    ["C# İLE PROGRAMLAMA", "3. Bölüm"]);
  assert.ok(sections.flatMap(section => section.paras).some(para => textOf(para).includes("@#} Bölüm")));
});
