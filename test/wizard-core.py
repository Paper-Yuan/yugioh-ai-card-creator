"""Run in the fixture directory containing core.dll and script/{constant,utility,procedure}.lua.
Targets Fluorohydride/ygopro-core, card_data with 16 setcodes (Windows x64).
"""
import ctypes as ct
import sqlite3
import re
from pathlib import Path

core = ct.CDLL(str(Path('core.dll').resolve()))
ptr = ct.c_void_p
u32 = ct.c_uint32
core.create_duel.restype = ptr
core.new_card.argtypes = [ptr,u32]+[ct.c_uint8]*5
core.get_log_message.argtypes = [ptr,ct.c_char_p]
core.end_duel.argtypes = [ptr]
core.preload_script.argtypes = [ptr,ct.c_char_p]
db = sqlite3.connect('file:cards.cdb?mode=ro',uri=True)
cards = {row[0]:row for row in db.execute('SELECT id,type,level,race,attribute,atk,def FROM datas')}
errors = []
@ct.CFUNCTYPE(u32,u32,ct.POINTER(u32))
def read(code,data):
    row = cards.get(code)
    if row:
        _,kind,level,race,attr,atk,defense = row
        data[0] = code
        for i,v in enumerate([kind,level&255,attr,race,atk,defense,level>>24,(level>>16)&255,defense if kind&0x4000000 else 0],10):
            data[i]=v
    return 0

@ct.CFUNCTYPE(u32,ptr,u32)
def log(duel,kind):
    buf=ct.create_string_buffer(4096)
    core.get_log_message(duel,buf)
    errors.append((code,buf.value.decode('utf8','replace')))
    return 0

core.set_card_reader(read)
core.set_message_handler(log)
for code,row in cards.items():
    script=Path('script',f'c{code}.lua')
    if not script.exists():
        assert row[1]&0x4000,f'missing script for {code}'  # tokens have no script
        continue
    duel=core.create_duel(123)
    core.new_card(duel,code,0,0,4 if row[1]&1 else 8,0,1)
    probe=Path('script','check-wizard.lua')
    source=script.read_text(encoding='utf8')
    refs=set(re.findall(r'\b(?:Duel|Card|Effect|aux|Group)\.\w+|\b[A-Z][A-Z]+_[A-Z0-9_]+',source))
    refs.discard('aux.AddEquipProcedure')  # fallback for other script libraries
    checks='\n'.join(f"assert({ref}~=nil,'missing {ref}')" for ref in sorted(refs))
    # IsExistingTarget requires a live chain reason_effect, absent during preload.
    safe='false' if 'Duel.IsExistingTarget' in source else 'true'
    probe.write_text(f"""
{checks}
local s=c{code}
assert(s and type(s.initial_effect)=='function','missing card script')
local c=Duel.GetFieldCard(0,{4 if row[1]&1 else 8},0)
assert(c and c:IsCode({code}),'missing fixture card')
local e=Effect.CreateEffect(c)
e:SetType(EFFECT_TYPE_IGNITION)
e:SetRange(LOCATION_MZONE)
c:RegisterEffect(e)
for _,i in ipairs({{1,2,3,4,'p'}}) do
  local tg=s['tg'..i]
  if tg and {safe} then
    assert(type(s['op'..i])=='function','missing operation')
    local valid=tg(e,0,Group.CreateGroup(),0,0,e,0,1,0,nil)
    assert(type(valid)=='boolean','missing activation check')
  end
end
""",encoding='utf8')
    if not core.preload_script(duel,b'./script/check-wizard.lua'):
        errors.append((code,'probe failed'))
    core.end_duel(duel)
print(len(cards),'core loads, errors:',len(errors))
for e in errors[:12]: print(e)
assert not errors
