import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnnotationWindowTitle } from '../src/components/MovableAnnotationPopup';
import { companionArrowTop, companionAttachment, findCompanionOpening, placeCompanion, snapCompanion } from '../src/components/popup-position';
import { annotationReferenceBranches, annotationReferenceChoices, captureAnnotationReferences, chatQuestionContent, searchAnnotationReferenceBranches } from '../src/domain/chat-references';
import { annotationWindows, type AnnotationWindow } from '../src/domain/companion-view';
import { contentHash } from '../src/domain/context-pool';
import { followUpsForAnswer } from '../src/domain/answer-revisions';
import { knowledgeFromAnnotation } from '../src/domain/knowledge';
import { SubAnnotationStreams } from '../src/domain/sub-annotation-streams';
import { subAnnotationPath } from '../src/domain/sub-annotation-tree';
import { addSubAnnotation, boundParentTurn, deleteSubAnnotation, removeAnnotationExchange, editSubAnnotation, finishSubAnnotationFollowUp, finishSubAnnotationRequest, prepareSubAnnotationFollowUp, prepareSubAnnotationRequest } from '../src/domain/sub-annotations';
import type { Annotation, Conversation, Workspace } from '../src/domain/types';
import { changeAnnotationReask, completeAnnotation, createAnnotation, createAssistantMessage, createConversation, createSiblingAnnotation, createUserMessage, mergeImportedWorkspace, prepareAnnotationRequest, updateAnnotationCopy, validateImport } from '../src/domain/workspace';
import { unpackWorkspace, WorkspaceCodec } from '../src/domain/workspace-codec';
import { saveNoteAnnotation } from '../src/domain/workspace';
import { defaultPopupBounds } from '../src/components/popup-position';

const snapshot = (conversation: Conversation): Workspace => ({ schemaVersion: 1, conversations: [conversation], activeConversationId: conversation.id });
function roundTrip(conversation: Conversation): Conversation {
  const { header, rows } = new WorkspaceCodec().pack(snapshot(conversation));
  return validateImport(unpackWorkspace({ ...header, records: rows })).conversations[0];
}

test('saved note supports selection and follow-ups without converting or replacing the note', () => {
  const {conversation,parent}=fixture();
  const raw=createAnnotation(conversation,{messageId:parent.messageId,versionId:parent.versionId,quote:parent.quote,anchor:parent.anchor,color:parent.color,mode:'note'});
  const base={...conversation,annotations:[parent,raw]};
  assert.throws(()=>prepareSubAnnotationFollowUp(base,raw.id,undefined,'draft'));
  const note='My hand-written observation about the two supports.';
  let c=saveNoteAnnotation(base,raw.id,note);
  const t=prepareSubAnnotationFollowUp(c,raw.id,undefined,'explain my note');
  assert.match(JSON.stringify(t.messages),/My hand-written observation/);
  assert(!t.messages.some(m=>m.role==='assistant' && m.content===note));
  assert(!JSON.stringify(t.messages).includes(parent.answer));
  const target={annotationId:raw.id,followUpId:t.followUpId};
  c=finishSubAnnotationFollowUp(t.conversation,target,'First reply');
  const next=prepareSubAnnotationFollowUp(c,raw.id,undefined,'continue');
  assert.match(JSON.stringify(next.messages),/First reply/);
  const sub=addSubAnnotation(c,raw.id,{quotedText:'two supports',parentAnswerHash:contentHash(note)});
  const request=prepareSubAnnotationRequest(sub.conversation,raw.id,sub.id,'only this part');
  assert.match(JSON.stringify(request.messages),/My hand-written observation/);
  c=finishSubAnnotationRequest(request.conversation,raw.id,sub.id,{answer:'Selection answer'});
  c=roundTrip(c);
  const before=c.annotations.find(a=>a.id===raw.id)!;
  assert.equal(before.note,note);assert.equal(before.status,'noted');assert.equal(before.answer,'');
  assert.equal(before.followUps![0].answer,'First reply');
  assert.equal(before.subAnnotations![0].answer,'Selection answer');
  c=roundTrip(saveNoteAnnotation(c,raw.id,'My revised thought'));
  const after=c.annotations.find(a=>a.id===raw.id)!;
  assert.equal(boundParentTurn(after,after.subAnnotations![0]).version,'old');
  assert.equal(followUpsForAnswer(after).length,0);
  assert.equal(followUpsForAnswer(after,'',note,'note').length,1);
  const retry=prepareSubAnnotationFollowUp(c,raw.id,undefined,'try again','',t.followUpId,undefined,'relevant',true);
  assert.match(JSON.stringify(retry.messages),/My hand-written observation/);
  assert.doesNotMatch(JSON.stringify(retry.messages),/My revised thought/);
  assert.equal(removeAnnotationExchange(c,target).annotations.find(a=>a.id===raw.id)!.note,'My revised thought');
});

test('a hand-written child note keeps its own follow-up, nested selection and exact version', () => {
  const {conversation,parent}=fixture();
  const text='Personal child reasoning.';
  const note=addSubAnnotation(conversation,parent.id,{quotedText:parent.answer.slice(0,5),parentAnswerHash:contentHash(parent.answer)},text);
  const turn=prepareSubAnnotationFollowUp(note.conversation,parent.id,note.id,'continue the child note');
  assert.match(JSON.stringify(turn.messages),/Personal child reasoning/);
  let c=finishSubAnnotationFollowUp(turn.conversation,{annotationId:parent.id,childId:note.id,followUpId:turn.followUpId},'Child follow-up reply');
  const grand=addSubAnnotation(c,parent.id,{parentSubId:note.id,quotedText:'reasoning',parentAnswerHash:contentHash(text)});
  const deep=prepareSubAnnotationRequest(grand.conversation,parent.id,grand.id,'explain reasoning');
  c=roundTrip(finishSubAnnotationRequest(deep.conversation,parent.id,grand.id,{answer:'Nested reply'}));
  assert.equal(c.annotations[0].subAnnotations?.find(ch=>ch.id===note.id)?.followUps?.[0].answer,'Child follow-up reply');
  const revised=roundTrip(editSubAnnotation(c,parent.id,note.id,{note:'Revised child.'}));
  assert.match(JSON.stringify(prepareSubAnnotationFollowUp(revised,parent.id,note.id,'retry','',turn.followUpId,undefined,'relevant',true).messages),/Personal child reasoning/);
  assert.doesNotMatch(JSON.stringify(prepareSubAnnotationFollowUp(revised,parent.id,note.id,'retry','',turn.followUpId,undefined,'relevant',true).messages),/Revised child/);
});

test('saved annotation reading size is larger, bounded, and independent of new drafts', () => {
  assert.deepEqual(defaultPopupBounds(1140,762),{width:390,maxHeight:360});
  assert.deepEqual(defaultPopupBounds(1140,762,undefined,true),{width:440,maxHeight:594});
  assert.deepEqual(defaultPopupBounds(1140,762,560,true),{width:560,maxHeight:594});
  assert.equal(defaultPopupBounds(450,762,undefined,true).width,426);
  assert.deepEqual(defaultPopupBounds(320,400,undefined,true),{width:296,maxHeight:312});
});
function fixture() {
  const conversation = createConversation('Synthetic companion');
  const page = { messageId: 'math-page', versionId: 'math-version', pageNumber: 1, text: 'Original proof anchor. Local document context for the proof.' };
  conversation.documents = [{ id: 'math-file', name: 'Synthetic.pdf', kind: 'pdf', size: 500, mimeType: 'application/pdf', createdAt: 1, pages: [page] }];
  const parent = createAnnotation(conversation, {
    ...page, quote: 'Original proof anchor', anchor: { selectors: [{ start: 0, end: 21, quote: 'Original proof anchor' }] },
    color: '#f3cf67', question: 'Parent card question',
  });
  conversation.annotations = [parent];
  const current = completeAnnotation(prepareAnnotationRequest(conversation, parent.id).conversation, parent.id, 'Parent card answer about the proof');
  return { conversation: current, parent: current.annotations[0] };
}
const parentOf = (conversation: Conversation, id: string) => conversation.annotations.find(item => item.id === id)!;
function createNode(conversation: Conversation, parent: Annotation, quote: string, question: string, answer: string, parentSubId?: string, turnIndex?: number) {
  const source = parentOf(conversation, parent.id).subAnnotations?.find(item => item.id === parentSubId);
  const parentAnswer = source ? turnIndex ? source.followUps![turnIndex - 1].answer : source.answer : parent.answer;
  const added = addSubAnnotation(conversation, parent.id, { quotedText: quote, parentAnswerHash: contentHash(parentAnswer), blockIndex: 0, parentSubId, turnIndex });
  const prepared = prepareSubAnnotationRequest(added.conversation, parent.id, added.id, question);
  return {
    id: added.id, messages: prepared.messages,
    conversation: finishSubAnnotationRequest(prepared.conversation, parent.id, added.id, { answer }),
  };
}
function addTurn(conversation: Conversation, parent: Annotation, childId: string, question: string, answer: string) {
  const request = prepareSubAnnotationFollowUp(conversation, parent.id, childId, question);
  const target = { annotationId: parent.id, childId, followUpId: request.followUpId };
  return { target, messages: request.messages, conversation: finishSubAnnotationFollowUp(request.conversation, target, answer) };
}

test('a truncated follow-up survives restart as an incomplete draft and retry replaces it', () => {
  const { conversation, parent } = fixture();
  const child = createNode(conversation, parent, 'Parent card answer', 'What follows?', 'A completed first turn.');
  const next = prepareSubAnnotationFollowUp(child.conversation, parent.id, child.id, 'Explain the details');
  const target = { annotationId: parent.id, childId: child.id, followUpId: next.followUpId };
  const failure = { error: 'Output limit', partial: 'Unfinished calculation' };
  const saved = roundTrip(finishSubAnnotationFollowUp(next.conversation, target, failure));
  const entry = saved.annotations[0].subAnnotations![0].followUps![0];
  assert.deepEqual(entry.incomplete, failure); assert.equal(entry.answer, '');
  const retry = prepareSubAnnotationFollowUp(saved, parent.id, child.id, entry.question, '', entry.id);
  assert(!JSON.stringify(retry.messages).includes(failure.partial));
  const done = roundTrip(finishSubAnnotationFollowUp(retry.conversation, target, 'Complete calculation.'));
  assert.equal(done.annotations[0].subAnnotations![0].followUps![0].incomplete, undefined);
});

test('first-level follow-ups keep the selected numbered answer and its own completed rounds across save and restore', () => {
  const { conversation, parent } = fixture();
  const other = createSiblingAnnotation(conversation, parent.id);
  const updated = updateAnnotationCopy(other.conversation, other.id, { question: 'Private sibling question' });
  const baseline = completeAnnotation(prepareAnnotationRequest(updated, other.id).conversation, other.id, 'Secret sibling answer');
  const initial = prepareSubAnnotationFollowUp(baseline, parent.id, undefined, 'Why this assumption?');
  const target = { annotationId: parent.id, followUpId: initial.followUpId };
  const streams = new SubAnnotationStreams(), controller = new AbortController();
  streams.start(target, controller);
  streams.append(initial.conversation, parent.id, controller, 'Unfinished thought');
  assert.equal(streams.get(parent.id)?.answer, 'Unfinished thought');
  const failed = roundTrip(finishSubAnnotationFollowUp(initial.conversation, target, { error: 'Interrupted', partial: 'Unfinished thought' }));
  const retry = prepareSubAnnotationFollowUp(failed, parent.id, undefined, 'Why this assumption?', '', target.followUpId);
  assert.equal(retry.conversation.annotations[0].followUps!.length, 1);
  assert.doesNotMatch(JSON.stringify(retry.messages), /Unfinished thought|Secret sibling/);
  const saved = roundTrip(finishSubAnnotationFollowUp(retry.conversation, target, 'Because the interval is closed.'));
  for (const policy of [undefined, { inputCap: 6000 }]) {
    const second = prepareSubAnnotationFollowUp(saved, parent.id, undefined, 'And the endpoints?', '', undefined, policy);
    const sent = second.messages.map(m => m.content).join(' ');
    for (const text of [parent.quote, parent.question, parent.answer, 'Why this assumption?', 'Because the interval is closed.', 'And the endpoints?']) assert.ok(sent.includes(text));
    assert.doesNotMatch(sent, /Private sibling|Secret sibling|Unfinished thought/);
  }
  assert.equal(saved.annotations[0].answer, parent.answer);
  assert.equal(saved.annotations[0].subAnnotations, undefined);
  assert.equal(saved.annotations[1].followUps, undefined);
  assert.equal(captureAnnotationReferences(saved, [parent.id])[0].followUps, undefined);
  assert.equal(captureAnnotationReferences(saved, [initial.followUpId])[0].answer, 'Because the interval is closed.');
  const merged = mergeImportedWorkspace(snapshot(saved), snapshot(saved)).conversations.at(-1)!;
  assert.notEqual(merged.annotations[0].followUps![0].id, target.followUpId);
  assert.equal(followUpsForAnswer(merged.annotations[0])[0].answer, 'Because the interval is closed.');
});

test('following up an annotated chat answer includes the bound answer version without its surrounding chat', () => {
  const chat = createConversation('Synthetic chat');
  const assistant = createAssistantMessage('The middle step squares the radius.', 'complete');
  chat.messages = [createUserMessage('Private surrounding question'), assistant, createAssistantMessage('Unrelated later chat', 'complete')];
  const note = createAnnotation(chat, { messageId: assistant.id, versionId: assistant.activeVersionId, color: '#f3cf67',
    quote: 'squares the radius', anchor: {}, question: 'Why square it?' });
  chat.annotations = [note];
  const answered = completeAnnotation(prepareAnnotationRequest(chat, note.id).conversation, note.id, 'The expression is an area.');
  const next = prepareSubAnnotationFollowUp(answered, note.id, undefined, 'What if the radius doubles?');
  assert.equal(next.plan, undefined);
  const wire = next.messages.map(m => m.content).join(' ');
  assert.match(wire, /The middle step squares the radius[\s\S]*Why square it[\s\S]*The expression is an area[\s\S]*What if the radius doubles/);
  assert.doesNotMatch(wire, /Private surrounding|Unrelated later/);
});

test('a sentence in a first-level follow-up keeps its source turn, and an edited root starts its own history', () => {
  const { conversation, parent } = fixture();
  const first = prepareSubAnnotationFollowUp(conversation, parent.id, undefined, 'How are the endpoints set?');
  const answer = 'Only the left endpoint is fixed.';
  const done = finishSubAnnotationFollowUp(first.conversation, { annotationId: parent.id, followUpId: first.followUpId }, answer);
  const child = addSubAnnotation(done, parent.id, { quotedText: 'left endpoint', turnIndex: 1, parentAnswerHash: contentHash(answer) });
  const local = prepareSubAnnotationRequest(child.conversation, parent.id, child.id, 'Why the left one?');
  assert.match(local.messages.at(-1)!.content, /How are the endpoints set\?[\s\S]*Only the left endpoint is fixed/);
  const edited = roundTrip(updateAnnotationCopy(done, parent.id, { answer: 'Independent revised explanation.' }));
  assert.equal(followUpsForAnswer(edited.annotations[0]).length, 0);
  assert.equal(followUpsForAnswer(edited.annotations[0], parent.question, parent.answer)[0].answer, answer);
  const fresh = prepareSubAnnotationFollowUp(edited, parent.id, undefined, 'What comes next?');
  assert.doesNotMatch(JSON.stringify(fresh.messages), /Only the left endpoint/);
  assert.throws(() => prepareSubAnnotationFollowUp(edited, parent.id, undefined, 'Old retry', '', first.followUpId));
});

test('third-level drill-down includes the path and only the direct upper exchange, even across numbered slots', () => {
  const { conversation, parent } = fixture();
  const sibling = createSiblingAnnotation(conversation, parent.id);
  const isolated = updateAnnotationCopy(sibling.conversation, sibling.id, { question: 'Other slot question' });
  const numbered = completeAnnotation(prepareAnnotationRequest(isolated, sibling.id).conversation, sibling.id, 'Other slot answer');
  const one = createNode(numbered, parent, 'analytic continuation', 'First ancestor question', 'First ancestor answer');
  const turn = addTurn(one.conversation, parent, one.id, 'Source turn question', 'Source turn answer');
  const two = createNode(turn.conversation, parent, 'identity theorem', 'Direct upper question', 'Direct upper answer', one.id, 1);
  assert.match(two.messages.at(-1)!.content, /Source turn question.*Source turn answer/s);
  assert.doesNotMatch(two.messages.at(-1)!.content, /First ancestor answer/);
  const three = createNode(two.conversation, parent, 'accumulation point', 'Why this point?', 'Third answer', two.id, 0);
  const prompt = three.messages.map(message => message.content).join('\n');
  assert.match(prompt, /Local document context/);
  assert.match(prompt, /Original proof anchor → analytic continuation → identity theorem → accumulation point/);
  assert.match(prompt, /Direct upper question.*Direct upper answer.*Why this point/s);
  assert.doesNotMatch(prompt, /First ancestor (question|answer)|Source turn (question|answer)|Parent card (question|answer)|Other slot (question|answer)/);
  const followOne = addTurn(three.conversation, parent, three.id, 'One more detail', 'Additional explanation');
  const followTwo = addTurn(followOne.conversation, parent, three.id, 'And one more?', 'Further explanation');
  assert.match(followTwo.messages.at(-1)!.content, /Direct upper answer.*Third answer.*One more detail.*Additional explanation.*And one more/s);
  assert.doesNotMatch(followTwo.messages.at(-1)!.content, /First ancestor answer|Other slot answer/);
});

test('legacy root nodes, descendant links and follow-up answers survive a compact backup and import', () => {
  const { conversation, parent } = fixture();
  const legacy = createNode(conversation, parent, 'Legacy quote', 'Legacy question', 'Legacy answer');
  const legacyNode = parentOf(legacy.conversation, parent.id).subAnnotations![0];
  assert.deepEqual(roundTrip(legacy.conversation).annotations[0].subAnnotations![0], legacyNode);
  assert.equal(legacyNode.parentSubId, undefined);
  const followed = addTurn(legacy.conversation, parent, legacy.id, 'Keep this turn?', 'Keep it.');
  const nested = createNode(followed.conversation, parent, 'New selection', 'Nested question', 'Nested reply', legacy.id, 1);
  const context = createUserMessage('Use the nested annotation');
  context.annotationReferences = captureAnnotationReferences(nested.conversation, [nested.id, legacy.id,followed.target.followUpId!]);
  const recorded = { ...nested.conversation, messages: [context] };
  assert.deepEqual(roundTrip(recorded), recorded);
  const imported = mergeImportedWorkspace(snapshot(conversation), snapshot(recorded)).conversations[1];
  const [head, leaf] = imported.annotations[0].subAnnotations!;
  assert.notEqual(head.id, legacy.id);
  assert.equal(leaf.parentSubId, head.id);
  assert.equal(leaf.turnIndex, 1);
  assert.notEqual(head.followUps![0].id, followed.target.followUpId);
  assert.equal(head.followUps![0].answer, 'Keep it.');
  assert.equal(imported.messages[0].annotationReferences![0].subAnnotation!.id, leaf.id);
  assert.match(chatQuestionContent(context, 'Next question'), /Original proof anchor.*Legacy quote → New selection.*Nested question.*Nested reply.*Keep this turn\?.*Keep it\./s);
});

test('personal sub-annotations persist, can be edited, and can be explicitly cited as notes', () => {
  const { conversation, parent } = fixture();
  const anchor = { quotedText: 'the proof', blockIndex: 0, parentAnswerHash: contentHash(parent.answer) };
  assert.throws(() => addSubAnnotation(conversation, parent.id, anchor, ' \n '), /请输入批注内容/);
  const created = addSubAnnotation(conversation, parent.id, anchor, 'Why compactness matters.\n\nTry a counterexample.');
  const text = 'Why compactness matters.\n\nTry a second counterexample.';
  const edited = editSubAnnotation(created.conversation, parent.id, created.id, { note: text });
  const saved = parentOf(edited, parent.id).subAnnotations![0];
  assert.equal(saved.note, text);
  assert.equal(saved.question, '');
  assert.equal(saved.answer, '');
  assert.equal(saved.request, undefined);
  assert.throws(() => prepareSubAnnotationRequest(edited, parent.id, saved.id, 'Submit'), /普通批注/);
  assert.throws(() => editSubAnnotation(edited, parent.id, saved.id, { answer: 'Override' }), /普通批注/);
  assert.throws(() => editSubAnnotation(edited, parent.id, saved.id, { note: ' ' }), /请输入批注内容/);

  const choices = annotationReferenceBranches(annotationReferenceChoices(edited.annotations));
  assert.equal(searchAnnotationReferenceBranches(choices, 'second counterexample')[0].children[0].id, saved.id);
  const question = createUserMessage('Discuss my observation');
  question.annotationReferences = captureAnnotationReferences(edited, [saved.id]);
  const copy = question.annotationReferences[0].subAnnotation!;
  assert.equal(copy.note, text);
  assert.match(chatQuestionContent(question, 'Discuss my observation'), /子批注笔记（读者自己的理解）：\nWhy compactness matters\.\n\nTry a second counterexample/);
  const card = knowledgeFromAnnotation(edited, parentOf(edited, parent.id), saved.id)!;
  assert.equal(card.content, text);
  assert.equal(card.origin.type, 'quote');
  assert.deepEqual(roundTrip({ ...edited, messages: [question] }), { ...edited, messages: [question] });
});

test('descendants can anchor to personal notes and same-passage siblings stay independent', () => {
  const { conversation, parent } = fixture();
  const text = 'My note about compactness and a limiting argument.';
  const root = addSubAnnotation(conversation, parent.id, { quotedText: 'the proof', parentAnswerHash: contentHash(parent.answer) }, text);
  const child = addSubAnnotation(root.conversation, parent.id, {
    quotedText: 'limiting argument', parentSubId: root.id, turnIndex: 0, blockIndex: 0,
    quoteOffset: text.indexOf('limiting argument'), parentAnswerHash: contentHash(text),
  });
  const asked = prepareSubAnnotationRequest(child.conversation, parent.id, child.id, 'Can we make the limit precise?');
  const content = asked.messages.at(-1)!.content;
  assert.match(content, /Original proof anchor → the proof → limiting argument/);
  assert.ok(content.includes(text));
  assert.match(content, /直接上一级笔记/);
  assert.doesNotMatch(content, /Parent card answer about the proof/);

  const other = addSubAnnotation(asked.conversation, parent.id, { quotedText: 'the proof', siblingOf: root.id });
  const sibling = parentOf(other.conversation, parent.id).subAnnotations!.at(-1)!;
  assert.notEqual(sibling.id, root.id);
  assert.equal(sibling.parentSubId, undefined);
  assert.equal(sibling.parentAnswerHash, contentHash(parent.answer));
  assert.equal(sibling.quotedText, 'the proof');
  assert.equal(sibling.note, undefined);
  const siblingQuestion = prepareSubAnnotationRequest(other.conversation, parent.id, sibling.id, 'A separate angle');
  assert.doesNotMatch(siblingQuestion.messages.at(-1)!.content, /My note about compactness|make the limit precise/);
  const nestedSibling = addSubAnnotation(other.conversation, parent.id, { quotedText: 'limiting argument', siblingOf: child.id }, 'My second angle.');
  const newNote = parentOf(nestedSibling.conversation, parent.id).subAnnotations!.at(-1)!;
  assert.equal(newNote.parentSubId, root.id);
  assert.equal(newNote.quoteOffset, text.indexOf('limiting argument'));
});

test('deleting a streaming subtree aborts stale fragments and completion cannot recreate either kind of reply', () => {
  const { conversation, parent } = fixture();
  const root = createNode(conversation, parent, 'Root', 'Root question', 'Root response');
  const leaf = createNode(root.conversation, parent, 'Leaf', 'Leaf question', 'Leaf response', root.id, 0);
  const sibling = createNode(leaf.conversation, parent, 'Other root', 'Other question', 'Other response');
  const first = prepareSubAnnotationRequest(sibling.conversation, parent.id, root.id, 'Replace root reply');
  const follow = prepareSubAnnotationFollowUp(first.conversation, parent.id, leaf.id, 'Follow-up while parent is reasked');
  const target = { annotationId: parent.id, childId: leaf.id, followUpId: follow.followUpId };
  const streams = new SubAnnotationStreams();
  const firstController = new AbortController(), followController = new AbortController();
  streams.start({ annotationId: parent.id, childId: root.id }, firstController);
  streams.start(target, followController);
  streams.append(follow.conversation, root.id, firstController, 'First chunk');
  streams.append(follow.conversation, leaf.id, followController, 'First chunk');
  assert.equal(streams.get(leaf.id)?.answer, 'First chunk');

  const removed = deleteSubAnnotation(follow.conversation, parent.id, root.id);
  streams.append(removed, root.id, firstController, 'Stale delta');
  streams.append(removed, leaf.id, followController, 'Stale delta');
  assert.equal(firstController.signal.aborted, true);
  assert.equal(followController.signal.aborted, true);
  assert.equal(streams.get(root.id)?.answer, 'First chunk');
  assert.equal(streams.get(leaf.id)?.answer, 'First chunk');
  assert.equal(finishSubAnnotationRequest(removed, parent.id, root.id, { answer: 'Late root answer' }), removed);
  assert.equal(finishSubAnnotationFollowUp(removed, target, 'Late follow-up answer'), removed);
  assert.deepEqual(removed.annotations[0].subAnnotations?.map(node => node.id), [sibling.id]);
});

test('window titles spell out the nesting level across tens, hundreds and larger depths', () => {
  const labels = [[1, '一'], [2, '二'], [3, '三'], [10, '十'], [11, '十一'], [20, '二十'],
    [101, '一百零一'], [110, '一百一十'], [10010, '一万零一十']] as const;
  for (const [level, number] of labels) {
    const title = renderToStaticMarkup(createElement(AnnotationWindowTitle, { id: 'title', level }));
    assert.ok(title.endsWith(`>${number}级批注</strong>`), title);
  }
});

test('annotation windows keep siblings, independent anchors and deep branches open together', () => {
  let windows: readonly AnnotationWindow[] = [];
  windows = annotationWindows(windows, { type: 'open-parent', id: 'slot-one', groupId: 'group-one' });
  windows = annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id: 'first-child', parentId: 'slot-one' });
  windows = annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id: 'sibling', parentId: 'slot-one' });
  let parentId = 'first-child';
  for (let depth = 2; depth <= 12; depth++) {
    const id = `level-${depth}`;
    windows = annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id, parentId });
    parentId = id;
  }
  windows = annotationWindows(windows, { type: 'open-parent', id: 'other-root', groupId: 'group-two' });
  windows = annotationWindows(windows, { type: 'open-child', ownerId: 'other-root', id: 'other-child', parentId: 'other-root' });
  assert.equal(windows.length, 16);
  windows = annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id: 'first-child', parentId: 'slot-one' });
  assert.equal(windows.length, 16);
  assert.equal(windows.at(-1)?.id, 'first-child');

  const draft = { quotedText: 'Selected formula', parentSubId: 'sibling', turnIndex: 1 };
  windows = annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id: 'draft', parentId: 'sibling', draft });
  windows = annotationWindows(windows, { type: 'commit', draftId: 'draft', savedId: 'saved' });
  assert.deepEqual(windows.at(-1), { kind: 'child', ownerId: 'slot-one', id: 'saved', key: 'draft', parentId: 'sibling', draft: undefined });
  windows = annotationWindows(windows, { type: 'close', ids: ['first-child'] });
  assert.deepEqual(new Set(windows.map(window => window.id)), new Set(['slot-one', 'sibling', 'saved', 'other-root', 'other-child']));

  windows = annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id: 'unsent', parentId: 'sibling', draft });
  windows = annotationWindows(windows, { type: 'close', ids: ['unsent'] });
  assert.equal(windows.some(window => window.id === 'unsent'), false);
  windows = annotationWindows(windows, { type: 'open-parent', id: 'slot-two', groupId: 'group-one' });
  assert.deepEqual(windows.map(window => window.id), ['other-root', 'other-child', 'slot-two']);
  assert.equal(annotationWindows(windows, { type: 'open-child', ownerId: 'slot-one', id: 'late-open', parentId: 'sibling' }), windows);
  assert.deepEqual(annotationWindows(windows, { type: 'clear' }), []);
});

const openingViewport = { width: 1440, height: 900, top: 54 };
const parentWindow = { left: 136, top: 180, width: 438, height: 370 };
const childSize = { width: 316, height: 180 };

test('child windows open along free edges and avoid covering a sibling header', () => {
  const preferred = { left: 583, top: 240 };
  const right = findCompanionOpening(parentWindow, childSize, preferred, openingViewport, [parentWindow]);
  assert.equal(right.side, 'right');
  const first = { ...placeCompanion(parentWindow, childSize, right, openingViewport), ...childSize };
  assert.deepEqual(first, { ...preferred, ...childSize });
  const next = findCompanionOpening(parentWindow, childSize, preferred, openingViewport, [parentWindow, first]);
  const sibling = placeCompanion(parentWindow, childSize, next, openingViewport);
  assert.ok(sibling.top >= first.top + first.height || sibling.top + childSize.height <= first.top || sibling.left >= first.left + first.width || sibling.left + childSize.width <= first.left);

  const farRight = { ...parentWindow, left: 850 };
  const left = findCompanionOpening(farRight, childSize, preferred, openingViewport, [farRight]);
  assert.equal(left.side, 'left');
  assert.equal(placeCompanion(farRight, childSize, left, openingViewport).left + childSize.width, farRight.left - 9);
  const narrow = { width: 510, height: 610, top: 54 };
  const crowded = findCompanionOpening(parentWindow, childSize, preferred, narrow, [parentWindow, first]);
  const inside = placeCompanion(parentWindow, childSize, crowded, narrow);
  assert.ok(inside.left >= 12 && inside.left + childSize.width <= 498 && inside.top >= 54);
});

test('returning to a citation can switch sides after the PDF anchor resolves and use the freer edge on narrow screens', () => {
  const view = { width: 1220, height: 814, top: 56 };
  const parent = { left: 610, top: 168, width: 440, height: 634 };
  const child = { width: 440, height: 375 };
  const open = (root: typeof parent, width: number) => {
    const viewport = { ...view, width };
    const side = findCompanionOpening(root, child, { left: root.left + 449, top: root.top + 125 }, viewport, [root]);
    return placeCompanion(root, child, side, viewport);
  };
  assert.equal(open(parent, view.width).left, 161);
  assert.equal(open({ ...parent, left: 100 }, view.width).left, 549);
  assert.equal(open({ ...parent, left: 300 }, 768).left, 12);
  assert.equal(open({ ...parent, left: 95 }, 768).left, 316);
});

test('releasing near a seam snaps and a root drag carries both snapped and free descendants at every depth', () => {
  const view = { width: 1800, height: 1000 };
  const released = { left: 599, top: 232, ...childSize };
  const snapped = snapCompanion(parentWindow, released, view);
  assert.deepEqual(snapped, { side: 'right', offset: 52 });
  const first = { ...placeCompanion(parentWindow, childSize, snapped, view), ...childSize };
  assert.equal(first.left, parentWindow.left + parentWindow.width + 9);
  const freeRelease = { left: 964, top: 330, ...childSize };
  const free = snapCompanion(first, freeRelease, view);
  assert.equal(free.side, 'free');
  const second = { ...placeCompanion(first, childSize, free, view), ...childSize };
  const thirdAttachment = { side: 'below', offset: 0 } as const;
  const third = placeCompanion(second, childSize, thirdAttachment, view);
  const shift = { left: 49, top: -81 };
  const movedRoot = { ...parentWindow, left: parentWindow.left + shift.left, top: parentWindow.top + shift.top };
  const movedFirst = { ...placeCompanion(movedRoot, childSize, snapped, view), ...childSize };
  const movedSecond = { ...placeCompanion(movedFirst, childSize, free, view), ...childSize };
  const movedThird = placeCompanion(movedSecond, childSize, thirdAttachment, view);
  for (const [before, after] of [[first, movedFirst], [second, movedSecond], [third, movedThird]]) {
    assert.deepEqual({ left: after.left - before.left, top: after.top - before.top }, shift);
  }
  const farUp = companionAttachment(movedRoot, { left: 64, top: 12 }, 'free');
  assert.equal(placeCompanion(movedRoot, childSize, farUp, view).top, 12);
  assert.equal(placeCompanion({ ...parentWindow, width: 480 }, childSize, snapped, view).left, first.left + 42);
});

test('magnetic pointers stay in the visible parent body and vanish after scrolling it away', () => {
  const child = { left: 583, top: 240, ...childSize };
  assert.equal(companionArrowTop(parentWindow, child, 'right', { center: 82, visibleTop: 40, visibleBottom: 260 }), 22);
  assert.equal(companionArrowTop(parentWindow, child, 'right', { center: 25, visibleTop: 72, visibleBottom: 220 }), 12);
  assert.equal(companionArrowTop(parentWindow, child, 'right', undefined), undefined);
  assert.equal(companionArrowTop(parentWindow, { ...child, left: 610 }, 'right', { center: 82, visibleTop: 40, visibleBottom: 260 }), undefined);
});
test('both branch targets stay valid as the displayed stack changes and a broken import keeps its nodes', () => {
  const { conversation, parent } = fixture();
  const a = createNode(conversation, parent, 'A', 'A question', 'A answer');
  const b = createNode(a.conversation, parent, 'B', 'B question', 'B answer', a.id, 0);
  const pendingA = prepareSubAnnotationFollowUp(b.conversation, parent.id, a.id, 'Ask A');
  const pendingB = prepareSubAnnotationFollowUp(pendingA.conversation, parent.id, b.id, 'Ask B');
  const targetA = { annotationId: parent.id, childId: a.id, followUpId: pendingA.followUpId };
  const targetB = { annotationId: parent.id, childId: b.id, followUpId: pendingB.followUpId };
  const streams = new SubAnnotationStreams();
  const ca = new AbortController(), cb = new AbortController();
  streams.start(targetA, ca);
  streams.start(targetB, cb);
  streams.append(pendingB.conversation, b.id, cb, 'B result');
  streams.append(pendingB.conversation, a.id, ca, 'A result');
  let next = finishSubAnnotationFollowUp(pendingB.conversation, targetB, streams.get(b.id)!.answer);
  next = finishSubAnnotationFollowUp(next, targetA, streams.get(a.id)!.answer);
  const nodes = parentOf(next, parent.id).subAnnotations!;
  assert.deepEqual(nodes.map(node => node.followUps![0].answer), ['A result', 'B result']);
  const broken = structuredClone(next);
  broken.annotations[0].subAnnotations![0].parentSubId = b.id;
  const repaired = roundTrip(broken);
  const repairedNodes = repaired.annotations[0].subAnnotations!;
  assert.equal(repairedNodes.length, 2);
  for (const node of repairedNodes) assert.equal(subAnnotationPath(repairedNodes, node.id)[0].parentSubId, undefined);
});

test('replacing and removing a middle turn preserves downstream versions through backup and retry', () => {
  const {conversation,parent} = fixture();
  const node = createNode(conversation,parent,'Parent card answer','Local question','Local answer');
  const first = addTurn(node.conversation,parent,node.id,'Original follow-up','Original turn answer');
  const second = addTurn(first.conversation,parent,node.id,'Downstream turn','Second turn answer');
  const selection = createNode(second.conversation,parent,'Original turn','Nested question','Nested answer',node.id,1);
  const edited = prepareSubAnnotationFollowUp(selection.conversation,parent.id,node.id,'Changed follow-up','',first.target.followUpId,undefined,'relevant',true);
  const target = {...first.target,replacement:edited.replacement};
  const failed = finishSubAnnotationFollowUp(edited.conversation,target,{error:'cancelled',partial:'partial'});
  assert.equal(failed.annotations[0].subAnnotations![0].followUps![0].answer,'Original turn answer');
  const updated = finishSubAnnotationFollowUp(edited.conversation,target,'Changed turn answer');
  const restored = roundTrip(removeAnnotationExchange(updated,first.target));
  const root = restored.annotations[0], owner = root.subAnnotations![0];
  assert.equal(owner.followUps![0].removed,true);
  assert.equal(owner.followUps![1].id,second.target.followUpId);
  assert.equal(boundParentTurn(root,root.subAnnotations![1]).answer,'Original turn answer');
  const retry = prepareSubAnnotationFollowUp(restored,parent.id,node.id,'Test old branch','',second.target.followUpId,undefined,'relevant',true);
  assert.match(JSON.stringify(retry.messages),/Original turn answer/);
  assert.doesNotMatch(JSON.stringify(retry.messages),/Changed turn answer/);
  const fresh = prepareSubAnnotationFollowUp(restored,parent.id,node.id,'New branch');
  assert.doesNotMatch(JSON.stringify(fresh.messages),/Second turn answer|Original turn answer|Changed turn answer/);
});

test('an emptied root selection can be asked again after restore while earlier children keep their source', () => {
  const { conversation, parent } = fixture();
  const child = createNode(conversation, parent, 'Parent card answer', 'Child question', 'Child answer');
  const empty = roundTrip(removeAnnotationExchange(child.conversation, { annotationId: parent.id }));
  const draft = changeAnnotationReask(empty, parent.id, 'start');
  const edited = roundTrip(changeAnnotationReask(draft, parent.id, 'edit', 'A different question at the same selection'));
  const prepared = prepareAnnotationRequest(edited, parent.id);
  const done = roundTrip(completeAnnotation(prepared.conversation, parent.id, 'A different answer'));
  const root = done.annotations[0];
  assert.equal(root.qaRemoved, undefined);
  assert.equal(root.quote, parent.quote);
  assert.equal(root.answer, 'A different answer');
  assert.equal(boundParentTurn(root, root.subAnnotations![0]).answer, parent.answer);
});
