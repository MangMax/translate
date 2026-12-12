export const actions = [
  {value:"translate",title:"翻译",instruction:""},
  {value:"polish",title:"润色",instruction:"润色原文，保留原语言、原意和格式。只给出润色后的文本。"},
  {value:"explain",title:"解释",instruction:"用{targetName}解释原文的含义、语法和使用场景。"},
  {value:"dictionary",title:"词典",instruction:"用{targetName}给出音标、词性、释义、常用搭配和双语例句。"},
  {value:"summary",title:"总结",instruction:"用{targetName}归纳重点，按段落列出关键结论。"},
  {value:"technical",title:"技术翻译",instruction:"将原文翻译成{targetName}，保留代码、变量、命令、路径和 Markdown 结构。"},
  {value:"custom",title:"自定义",instruction:""}
];

export function termsFor(text:string, glossary:string) {
  const terms = new Map<string,string>();
  const lower = text.toLowerCase();
  for (const line of glossary.split(/\r?\n/)) {
    const [word,...rest] = line.split(/\t|=/);
    const key = word.trim();
    if (key && lower.includes(key.toLowerCase())) terms.set(key,rest.join("=").trim() || key);
  }
  return [...terms].slice(0,100).map(([key,target])=>key+" → "+target).join("\n");
}
