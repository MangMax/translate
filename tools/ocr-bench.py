"""Generate text-only samples. Run with 'make', then run nsh test, then run 'score'."""
import base64, io, json, statistics, subprocess, sys, time, unicodedata
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT=Path(__file__).resolve().parent.parent
WORK=ROOT/'.nsh'/'ocr'
CASES=[
    ("阅读与翻译  保存到收藏夹",16,False),
    ("在设置中选择识别语言",12,True),
    ("Hello, world!  Version 1.2.0",15,False),
    ("The quick brown fox jumps over the lazy dog.",13,True),
    ("打开文件 Open File   Ctrl+Alt+S",14,True),
    ("OCR 识别速度提高了 18.5%",18,False),
    ("端口 8080  localhost:3425/v1",12,False),
    ("Translate selected text\n按下快捷键开始翻译",20,True),
    ("2026-12-12  12:34:56  ￥128.00",14,False),
    ("设置 Settings   图像 Image   音频 Audio",13,True),
]
def samples(scaled=False):
    for expected,px,dark in CASES:
        font=ImageFont.truetype("C:/Windows/Fonts/msyh.ttc",px)
        box=ImageDraw.Draw(Image.new("RGB",(4,4))).multiline_textbbox((0,0),expected,font=font,spacing=8)
        bitmap=Image.new("RGB",(box[2]+28,box[3]+22),"#29282c" if dark else "white")
        ImageDraw.Draw(bitmap).multiline_text((14,10),expected,font=font,spacing=8,fill="#f5f5f5" if dark else "#151515")
        if scaled:
            scale=min(3,1400/bitmap.width)
            bitmap=bitmap.resize((int(bitmap.width*scale),int(bitmap.height*scale)),Image.Resampling.BILINEAR)
        data=io.BytesIO()
        bitmap.save(data,format="PNG")
        yield base64.b64encode(data.getvalue()).decode()
def normalize(s):
    return "".join(unicodedata.normalize("NFKC",s).split())
def distance(a,b):
    last=list(range(len(b)+1))
    for i,x in enumerate(a):
        row=[i+1]
        for j,y in enumerate(b):
            row.append(min(row[-1]+1,last[j+1]+1,last[j]+(x!=y)))
        last=row
    return last[-1]
def score(name,items):
    total=errors=correct=0
    for (expected,_,_),(_,actual) in zip(CASES,items,strict=True):
        a,b=normalize(expected),normalize(actual)
        total+=len(a)
        errors+=distance(a,b)
        correct+=int(a==b)
        if a!=b: print(name,expected,actual)
    print(name, "edits",errors,"characters",total,"CER",round(errors/total*100,2),
          "exact",correct,"median ms",round(statistics.median(t for t,_ in items),1))
if sys.argv[1]=="make":
    test=ROOT/"LocalOcrBench.test.ts"
    if test.exists(): raise SystemExit("benchmark file already exists")
    test.write_text('''import { Sys } from "app-native";
import { test } from "nsh/test";
test("local OCR benchmark",async()=>{
 const input='''+json.dumps(list(samples())+list(samples(True)))+''';
 const output=[];
 for(const image of [input[0],...input]){
   const t=Date.now();
   const result=JSON.parse(await Sys.ocr(image,"auto"));
   output.push([Date.now()-t,result.linesText]);
 }
 console.log("WINDOWS_OCR="+JSON.stringify(output.slice(1)));
},45000);
''',encoding="utf-8")
elif sys.argv[1]=="score":
    log=(ROOT/".nsh"/"bench.log").read_text(encoding="utf-8")
    windows=json.loads(log.split("WINDOWS_OCR=")[1].splitlines()[0])
    score("Windows",windows[:len(CASES)])
    score("Windows-crop",windows[len(CASES):])
    for name in ["tiny","small"]:
        proc=subprocess.Popen([str(WORK/"translate-ocr.exe"),name],cwd=WORK,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        def read(sample):
            start=time.perf_counter()
            proc.stdin.write((sample+"\n").encode())
            proc.stdin.flush()
            raw=proc.stdout.readline()
            item=json.loads(raw)
            return (time.perf_counter()-start)*1000,item["linesText"]
        cases=list(samples())
        print(name,"cold ms",round(read(cases[0])[0],1))
        score(name,[read(x) for x in cases])
        score(name+"-crop",[read(x) for x in samples(True)])
        proc.stdin.close()
        proc.wait(5)
