"""Small offline Word writer for headings, paragraphs, lists and pipe tables."""
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED
import re, sys
from io import BytesIO
w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
def paragraph(text, size=22, bold=False, color="24364B"):
    content = []
    for segment in re.split(r'(\*\*.+?\*\*)',text):
        strong = segment.startswith('**') and segment.endswith('**')
        value = escape(segment[2:-2] if strong else segment)
        style = '<w:b/>' if bold or strong else ''
        content.append(f'<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="PingFang SC"/>{style}<w:color w:val="{color}"/><w:sz w:val="{size}"/></w:rPr><w:t xml:space="preserve">{value}</w:t></w:r>')
    return '<w:p><w:pPr><w:spacing w:before="80" w:after="100" w:line="330" w:lineRule="auto"/></w:pPr>'+''.join(content)+'</w:p>'
def table(rows):
    width = max(map(len, rows))
    if width > 32: raise ValueError("too many columns")
    out = ['<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid>',f'<w:gridCol w:w="{9000//width}"/>'*width,'</w:tblGrid>']
    for i,row in enumerate(rows):
        out.append('<w:tr>')
        if not i: out.append('<w:trPr><w:tblHeader/></w:trPr>')
        for text in row+['']*(width-len(row)):
            bg = '16535C' if not i else ('ECF4F4' if i%2 else 'F7F9FA')
            out.append(f'<w:tc><w:tcPr><w:tcW w:w="{9000//width}" w:type="dxa"/><w:shd w:fill="{bg}"/></w:tcPr>'+paragraph(text,20,not i,'FFFFFF' if not i else '24364B')+'</w:tc>')
        out.append('</w:tr>')
    return ''.join(out)+'</w:tbl>'
lines = re.sub('[\x00-\x08\x0b-\x0c\x0e-\x1f]', '',sys.stdin.buffer.read().decode()).splitlines()
parts,rows=[],[]
for line in lines+['']:
    s=line.strip()
    if s.startswith('|') and s.endswith('|') and s.count('|')>=2:
        cells=[c.strip() for c in s[1:-1].split('|')]
        if not all(re.fullmatch(':?-{3,}:?',c) for c in cells):rows.append(cells)
        continue
    if rows: parts.append(table(rows));rows=[]
    h=re.match(r'^(#{1,6})\s+(.+)',s)
    if h:parts.append(paragraph(h[2],36 if len(h[1])==1 else 27,True,'16535C'))
    elif s:parts.append(paragraph(re.sub(r'^[-*] ','•  ',s)))
xml=f'<w:document xmlns:w="{w}"><w:body>'+''.join(parts)+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:bottom="1300" w:left="1400" w:right="1400" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>'
archive = BytesIO()
with ZipFile(archive,'w',ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr('word/document.xml',xml)

sys.stdout.buffer.write(archive.getvalue())
