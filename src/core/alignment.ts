export interface Pair { source:string; target:string }
export interface Alignment { start:number; end:number; source:string; index:number }

export function splitSentences(text:string) {
  const spans: {start:number;end:number;text:string}[]=[];
  // Keep closing punctuation with its sentence, and avoid decimals and common titles.
  const boundary = /[。！？!?]+[”’」』"')）]*|[.]+[”’"')]*(?=\s|$)|\r?\n+|$/g;
  let at=0;
  for (const m of text.matchAll(boundary)) {
    const end=m.index!+m[0].length;
    const raw=text.slice(at,end);
    if (m[0]==="." && /\b(?:mr|mrs|ms|dr|prof|vs|e\.g|i\.e)\.$/i.test(raw) && end<text.length) continue;
    const value=raw.trim();
    if (value) {
      const start=at+raw.indexOf(value);
      spans.push({start,end:start+value.length,text:value});
    }
    at=end;
  }
  return spans;
}
export function align(source:string,target:string,pairs?:Pair[]):Alignment[] {
  if (!source || !target || source.length+target.length>40000 || /(^|\n)(#{1,6} |[-*] |\x60\x60\x60)/.test(target)) return [];
  const sentences=splitSentences(source);
  if (pairs && pairs.length>1) {
    const rows: Alignment[]=[];
    let at=0, original=0;
    for (const pair of pairs) {
      const start=target.indexOf(pair.target,at);
      const sourceStart=source.indexOf(pair.source,original);
      if(start<0 || sourceStart<0 || !pair.source || !pair.target) break;
      original=sourceStart+pair.source.length;
      at=start+pair.target.length;
      rows.push({start,end:at,source:pair.source,index:sentences.findIndex(s=>s.start===sourceStart && s.end===original)});
    }
    if(rows.length===pairs.length) return rows;
  }
  const translated=splitSentences(target);
  if(sentences.length<2 || sentences.length!==translated.length) return [];
  return translated.map(({start,end},index)=>({start,end,index,source:sentences[index].text}));
}

type Line={text:string;bounds:{origin:{x:number;y:number};size:{width:number;height:number}}};
function weight(c:string) {
  if (/[\u3000-\u9fff\uff00-\uffef]/.test(c)) return 1;
  if (/[ilI.,'!:;\s]/.test(c)) return .27;
  if (/[mwMW]/.test(c)) return .83;
  return .53;
}
// Use the actual wrapped line bounds. Inline text has no independent mouse targets in NSH.
export function offsetAt(text:string,lines:Line[],x:number,y:number) {
  let at=0;
  for(const line of lines) {
    const {origin,size}=line.bounds;
    const start=text.indexOf(line.text,at);
    if (start<0) return -1;
    at=start+line.text.length;
    if (y<origin.y || y>=origin.y+size.height) continue;
    if (x<origin.x || x>=origin.x+size.width) return -1;
    let distance=(x-origin.x)/size.width * Array.from(line.text).reduce((a,c)=>a+weight(c),0);
    let position=start;
    for(const c of line.text) {
      distance-=weight(c);
      if(distance<0) return position;
      position+=c.length;
    }
  }
  return -1;
}
