// Small offline word-frequency profiles. Abstain on a tie or weak evidence.
const profiles: Record<string,string> = {
  en:"the and of to is that it this in on with you for are from have not a an open file hello world how",
  fr:"le la les de du des un une et est pour pas dans vous avec nous je suis bonjour merci comment ça français",
  de:"der die das ein eine ich und ist zu nicht mit auf für den wie geht hallo danke",
  es:"el la los las de del una un y que en por para con es cómo estás hola gracias español",
  it:"il lo la le della che per gli di in una non questo sono ciao grazie buongiorno",
  pt:"um uma do da dos para com que não por você mais também bom dia olá obrigado",
  nl:"de het een en voor niet van dit met zijn ik goed hallo bedankt",
  pl:"nie jest to i się jak na że do dla czy dzień dobry dziękuję",
  sv:"och att det är en på med för som du inte jag hej tack",
  tr:"bir ve bu için ile nasıl değil ben ne çok teşekkür merhaba",
  vi:"tôi là và các của không với bạn xin chào cảm ơn những này",
  id:"saya dan ini yang dengan untuk tidak anda bisa terima kasih selamat pagi",
  ms:"saya dan ini yang dengan untuk tidak anda boleh terima kasih selamat datang ialah"
};
const weights = new Map<string, string[]>();
for (const [lang, words] of Object.entries(profiles)) for (const word of words.split(" ")) {
  weights.set(word, [...(weights.get(word) ?? []), lang]);
}
export function latinLanguage(text: string) {
  const scores = new Map<string,number>();
  for (const word of text.toLowerCase().split(/[^a-zÀ-žḀ-ỿ]+/)) {
    const langs = weights.get(word) ?? [];
    for (const lang of langs) scores.set(lang, (scores.get(lang) ?? 0) + (word.length > 4 ? 2 : 1) / langs.length);
  }
  const ranked = [...scores].sort((a,b) => b[1]-a[1]);
  return ranked.length && ranked[0][1] >= 1.8 && ranked[0][1] - (ranked[1]?.[1] ?? 0) > 0.8 ? ranked[0][0] : null;
}
