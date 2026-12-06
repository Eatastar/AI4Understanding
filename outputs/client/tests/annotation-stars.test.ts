import assert from 'node:assert/strict';
import test from 'node:test';
import { exchangeChoices, scopedStarRows, setScopeStars, toggleExchangeStar } from '../src/knowledge/annotation-materials';
import type { Annotation, SubAnnotation, SubAnnotationFollowUp } from '../src/domain/types';

function turn(id:string, extra:Partial<SubAnnotationFollowUp> = {}):SubAnnotationFollowUp {
  return {id, question:'Q '+id, answer:'A '+id, createdAt:1, updatedAt:1, ...extra};
}
function child(id:string,parentSubId?:string):SubAnnotation { return {...turn(id),quotedText:'A',parentSubId}; }
function example():Annotation {
  return {...turn('root'),conversationId:'c',messageId:'m',versionId:'v',quote:'original',anchor:{},color:'#ff0',edited:false,status:'answered',
    followUps:[turn('r1'),turn('r2',{starred:true}),turn('removed',{removed:true,starred:true})],
    subAnnotations:[
      {...child('child'),followUps:[turn('c1'),turn('old',{parentRevisionId:'historical',starred:true})]},
      {...child('grand','child'),followUps:[turn('g1')]},
      {...child('sibling'),note:'Personal note',answer:'',question:''},
      {...child('deep','grand'),turnIndex:1},
    ]};
}
const ids=(root:Annotation,id?:string,deep=true)=>scopedStarRows(root,id,deep).map(row=>row.id);
const marked=(root:Annotation)=>scopedStarRows(root,undefined,true).filter(row=>row.starred).map(row=>row.id);

test('each question, follow-up or note toggles independently, including nested turns',()=>{
  const root=example();const after=toggleExchangeStar(toggleExchangeStar(toggleExchangeStar(root), 'grand','g1'),'sibling');
  assert.deepEqual(marked(after),['root','r2','old','g1','sibling']);
  assert.deepEqual(marked(root),['r2','old']);
  assert.deepEqual(exchangeChoices(after).filter(x=>x.starred).map(x=>x.id),marked(after));
});
test('this window includes its own first exchange and follow-ups only',()=>{
  const root=example(); const next=setScopeStars(root,'child',false,true);
  assert.deepEqual(ids(next,'child',false),['child','c1','old']);
  assert.deepEqual(marked(next),['r2','child','c1','old']);
  assert.equal(next.subAnnotations![1],root.subAnnotations![1]);
  assert.equal(next.followUps, root.followUps);
  assert.equal(setScopeStars(next,'child',false,true),next);
});
test('recursive changes reach deep descendants without changing parent, sibling or answer bindings',()=>{
  const root=example();const set=setScopeStars(root,'child',true,true);
  assert.deepEqual(marked(set),['r2','child','c1','old','grand','g1','deep']);
  assert.deepEqual(marked(setScopeStars(set,'child',true,false)),['r2']);
  assert.equal(set.subAnnotations![2],root.subAnnotations![2]);
  assert.equal(set.subAnnotations![0].followUps![1],root.subAnnotations![0].followUps![1]);
  assert.equal(set.subAnnotations![3].turnIndex,1);
  assert.equal(setScopeStars(root,'unknown',true,true),root);
});
test('root bulk scope recurses through removed owners and ignores tombstones, unasked drafts and removed turns',()=>{
  const root=example();root.qaRemoved=true;root.question='';root.answer='';
  const original=root.subAnnotations![0];root.subAnnotations![0]={...original,question:'',answer:''};
  const set=setScopeStars(root,undefined,true,true);
  assert.deepEqual(marked(set),['r1','r2','c1','old','grand','g1','sibling','deep']);
  const unset=setScopeStars(set,undefined,true,false);
  assert.equal(unset.followUps![2],root.followUps![2]);
  assert.deepEqual(ids({...example(),status:'draft'},undefined,false),['r1','r2']);
  assert.deepEqual(ids({...example(),deletedAt:1}),[]);
});
