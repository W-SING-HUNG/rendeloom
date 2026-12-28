"""Recreate the static social card with Pillow and the open-font Inter and Noto Sans CJK.
No personal or event data is used. Run from any working directory.
INTER_FONTS and NOTO_CJK_FONTS may point at local font directories.
"""
from pathlib import Path
from math import sin, pi
import os
import argparse
from PIL import Image, ImageDraw, ImageFont

parser=argparse.ArgumentParser(description="Rebuild the localized RendeLoom social card.")
parser.add_argument("--language",choices=("zh","en"),default="zh")
language=parser.parse_args().language
english=language=="en"
S = 2
img = Image.new('RGB', (1200*S,630*S), '#f8f8f4')
d = ImageDraw.Draw(img)
inter=Path(os.getenv('INTER_FONTS','/usr/share/fonts/truetype/artifacts/inter'))
noto=Path(os.getenv('NOTO_CJK_FONTS','/usr/share/fonts/opentype/noto'))
def f(size,family='zh',bold=False):
    font=(inter/('Inter_700Bold.ttf' if bold else 'Inter_400Regular.ttf') if family=='en' else noto/('NotoSansCJK-Bold.ttc' if bold else 'NotoSansCJK-Regular.ttc'))
    return ImageFont.truetype(str(font),size*S,index=0 if family=='en' else 2)
def box(bounds,fill,r=0):
    b=tuple(round(x*S) for x in bounds)
    d.rounded_rectangle(b,radius=r*S,fill=fill)
def text(x,y,string,font,col):
    d.text((x*S,y*S),string,font=font,fill=col,anchor='lt')
def line(points,fill,width=1):
    d.line([(round(x*S),round(y*S)) for x,y in points],fill=fill,width=width*S,joint='curve')
def dot(x,y,r,col):
    d.ellipse(((x-r)*S,(y-r)*S,(x+r)*S,(y+r)*S),fill=col)
paper,ink,blue,muted='#f8f8f4','#192523','#244fe4','#4d5c54'
# Original three-ribbon mark.
box((55,52,109,106),blue,13)
for a,b in [((66,87),(78,69)),((75,91),(91,68)),((88,91),(98,76))]:
    line([a,b],paper,4);dot(*a,2,paper);dot(*b,2,paper)
text(123,65,'RendeLoom',f(30,'en',True),ink)
line([(55,182),(87,182)],blue,3)
if english:
    text(99,170,"SCHEDULING, TOGETHER",f(16,"en",True),blue)
    text(52,220,"Make time",f(73,"en",True),ink)
    text(52,315,"for what matters.",f(55,"en",True),blue)
    text(56,451,"One link to find a time that works.",f(23,"en"),muted)
else:
    text(99,170,'多人约时间',f(20,'zh',True),blue)
    text(52,224,'好时间，',f(79,'zh',True),ink)
    text(52,326,'一起定。',f(79,'zh',True),blue)
    text(56,459,'一个链接，让大家选出方便的时间。',f(24),muted)
# A single converging weave on a private, data-free diagram.
x0,y0,x1,y1=625,55,1145,533
box((x0,y0,x1,y1),blue,28)
for x in range(x0+29,x1-12,32):line([(x,y0+22),(x,y1-22)],'#3159e5')
for y in range(y0+32,y1-12,32):line([(x0+18,y),(x1-18,y)],'#3159e5')
text(657,83,'TIME / TOGETHER',f(16,'en',True),'#eaf0ff')
dot(1104,93,5,'#ffe0a0')
center=882
for y in range(145,438,14):line([(center,y),(center,y+6)],'#a9bafc',2)
for left,right,color in [(210,213,'#a8c2ff'),(294,294,'#ffe09b'),(378,374,'#f9fbf2')]:
    pts=[]
    for k in range(401):
        t=k/400
        # Three strands meet at the same x and separate at either edge.
        pos=(1-t)*left+t*right
        y=pos+(294-pos)*(sin(pi*t)**3)
        pts.append((658+448*t,y))
    line(pts,'#1b40c7',26);line(pts,color,18)
    for x,y in [pts[0],pts[-1]]:dot(x,y,9,color)
dot(882,294,21,'#1738a9');dot(882,294,15,'#ffe09b');line([(875,294),(880,299),(890,288)],'#243445',3)
text(657,471,'Different schedules. One plan.' if english else '不同的日程，同一个交点。',f(20,'en' if english else 'zh',True), '#ffffff')
line([(55,552),(1145,552)],'#ccd3ca')
text(55,577,'Friends  /  Communities  /  Remote teams' if english else '朋友聚会  /  兴趣社群  /  跨区团队',f(17,'en' if english else 'zh'),muted)
text(953,577,'GROUP SCHEDULING',f(15,'en',True),blue)
out=Path(__file__).resolve().parents[1]/'public'/('share-card-en.png' if english else 'share-card.png')
img.resize((1200,630),Image.Resampling.LANCZOS).save(out,optimize=True)
