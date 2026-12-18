/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');
const {parse,format,library,MAX_HISTORY,MAX_NOTE,MAX_LABEL,STORAGE_KEY,HISTORY_KEY}=require('../web/places.js');
function position(text,expected){
 const result=parse(text);
 assert(result,text);
 result.forEach((v,i)=>assert(Math.abs(v-expected[i])<1e-10,`${text} → ${result}, expected ${expected}`));
}
const point=[18.359,59.4036];
for(const text of [
 '59.4036, 18.359',' 59.4036,18.359 ','59.4036 18.359','59,4036; 18,359','59,4036 18,359',
 '59,4036, 18,359','59.4036° N, 18.359° E','N59,4036 Ö018,359','59.4036n 18.359ö',
 '59.4036N18.359E','N59°24.216’E018°21.54’',
 '59° 24.216′ N, 018° 21.540′ E', "N 59°24,216' Ö 018°21,54'", '59°24.216′ 18°21.54′',
 '59°24′12.96″N 18°21′32.4″Ö', "59° 24' 12,96\" N; 18° 21' 32,4\" E"
])position(text,point);
for(const text of ['-59.4036, -18.359','−59,4036; −18,359','59,4036s 018,359v','S 59°24.216′ W 18°21.54′']){
 position(text,[-18.359,-59.4036]);
}
position('+59.5, -18',[-18,59.5]);
position('59, 18',[18,59]);
position('85° 0′ N, 180° 0′ W',[-180,85]);
position('85 S 180 Ö',[180,-85]);
position('0;0',[0,0]);
assert.equal(format(point),'59.40360° N, 18.35900° E');
assert.equal(format([-18.359,-59.4036]),'59.40360° S, 18.35900° W');
for(const p of [point,[0,0],[180,-85],[-180,85],[-.00001,.00001],[-45.00012,-10.54012]]){
 assert.deepEqual(parse(format(p)),p);
}
for(const text of [
 undefined,null,0,[],{},'', '  ','Stockholm','Västra 59','Norr 59 Ö 18','Ö 59,4036','59N 18N','N59 S18',
 '59° N, 18','N59°N E18°E','-59N 18E','59S +18E','18°E 59°N','59,18','59,4036','59,18,19',
 '59,18,345','59° 24.216','59°24.216′N','85.01 18','-85.1; 0','0, 180.00001','0 -181','85°1′ N, 18° E',
 '85.0000000000000000001, 180','59; -180,0000000000000001',
 '59°N 180°0′1″E','59° 60′ N 18° E','59° 59′ 60″ N 18° E','59.1° 30′ N, 18° E',
 '59° 12.5′ 2″ N 18° E','59 30 18 20','1;2;3','59,, 18','59. 18','.5, 18','1e1, 18',
 '0x3B, 18','NaN, 18','infinity; 18','59.4, 18.3 hamn','59 18'.padEnd(500,' ')
])assert.equal(parse(text),null,String(text));

const data=new Map(),storage={
 getItem:key=>data.get(key)??null,
 setItem:(key,value)=>data.set(key,value),
 removeItem:key=>data.delete(key)
};
const book=library(storage),other=library(storage);
const selected={label:'Hamn',coordinates:point,chart_id:'east'};
const response={...selected,chart_title:'Chart title',bounds:[0,0,1,1],photos:[{src:'private'}],note:'New note'};
assert.deepEqual(book.history(),[]);
assert.deepEqual(book.list(),[]);
assert.deepEqual(book.recent(response),selected);
assert.deepEqual(JSON.parse(data.get(HISTORY_KEY)),[selected]);
const first=book.save(response);
assert.deepEqual(first,{...selected,note:'New note',id:first.id});
assert.deepEqual(JSON.parse(data.get(STORAGE_KEY)),[first]);
const second=other.save(selected);
assert.notEqual(first.id,second.id);
assert.equal(second.note,'');
assert.deepEqual(book.list(),[second,first]);
const edited=book.save({...first,label:'  Min hamn  ',note:'Rad 1\nRad 2'});
assert.deepEqual(edited,{...first,label:'Min hamn',note:'Rad 1\nRad 2'});
assert.deepEqual(other.list(),[edited,second]);
other.list()[0].coordinates[0]=42;
assert.deepEqual(book.list(),[edited,second]);
assert.deepEqual(book.history(),[selected]);
book.recent({...selected,chart_id:'west'});
book.recent({...selected,coordinates:[11,52]});
book.recent(first);
assert.equal(other.history().length,3);
assert.deepEqual(other.history()[0],selected);
assert.equal(MAX_HISTORY,12);
for(let i=1;i<=15;i++)book.recent({...selected,label:String(i)});
assert.deepEqual(other.history().map(p=>p.label),Array.from({length:12},(_,i)=>String(15-i)));
book.clearHistory();
assert.deepEqual(other.history(),[]);
assert.deepEqual(other.list(),[edited,second]);
assert.equal(book.remove(first.id),true);
assert.equal(other.remove(first.id),false);
assert.throws(()=>other.save(first),{code:'placeMissing'});
assert.deepEqual(book.list(),[second]);

const snapshot=data.get(STORAGE_KEY);
for(const coordinates of [null,{},[],[1,2,3],[181,0],[0,-86],['18',59],[null,0],[0,false],[NaN,0],[0,Infinity]]){
 assert.throws(()=>format(coordinates),{code:'invalidPlace'});
 assert.throws(()=>book.save({...selected,coordinates}),{code:'invalidPlace'});
 assert.throws(()=>book.recent({...selected,coordinates}),{code:'invalidPlace'});
}
for(const bad of [{label:' '},{label:3},{label:'a'.repeat(MAX_LABEL+1)},{note:'a'.repeat(MAX_NOTE+1)},{note:{}},{chart_id:12}]){
 assert.throws(()=>book.save({...selected,...bad}),{code:'invalidPlace'});
}
const blocked=library({getItem(){throw Error('Storage disabled')}});
assert.throws(()=>blocked.list(),{code:'storageUnavailable'});
assert.throws(()=>blocked.recent(selected),{code:'storageUnavailable'});
const full=library({...storage,setItem(){throw new DOMException('Full','QuotaExceededError')}});
assert.throws(()=>full.save(selected),{code:'storageFull'});
assert.throws(()=>full.remove(second.id),{code:'storageFull'});
assert.throws(()=>full.recent(selected),{code:'storageFull'});
assert.equal(data.get(STORAGE_KEY),snapshot);
data.set(HISTORY_KEY,'bad');
assert.throws(()=>book.history(),{code:'storageCorrupt'});
assert.throws(()=>book.recent(selected),{code:'storageCorrupt'});
assert.deepEqual(book.list(),[second]);
book.clearHistory();
assert.deepEqual(book.history(),[]);
for(const damaged of ['{','[null]','{}',JSON.stringify([first,first]),JSON.stringify([{...second,coordinates:[null,0]}])]){
 data.set(STORAGE_KEY,damaged);
 assert.throws(()=>book.list(),{code:'storageCorrupt'});
 assert.throws(()=>book.save(selected),{code:'storageCorrupt'});
 assert.throws(()=>book.remove(second.id),{code:'storageCorrupt'});
 assert.equal(data.get(STORAGE_KEY),damaged);
}
console.log('Coordinate search, selected history and saved places passed');
