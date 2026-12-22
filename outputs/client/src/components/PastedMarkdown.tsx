import { createElement, Fragment, memo, type ReactNode } from 'react';
import { readingRuns, type ReadingDocument, type ReadingNode, type ReadingRun } from '../domain/reading-markdown';
import { previewWikiFormula } from '../knowledge/wiki-formula';

const offsets = (run: ReadingRun) => ({'data-src-a':run.start, 'data-src-b':run.end,
  'data-src-atom':run.display !== undefined || run.end - run.start !== run.value.length ? '' : undefined});

// Small lexical colour layer only. Code remains selectable, inert text.
function tokens(value:string) {
  const pattern = /((?:\/\/|#)[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\b(?:import|export|from|return|for|while|if|elif|else|try|catch|except|raise|def|class|function|const|let|var|in|as|of|and|or|not|async|await|new|true|false|none|null|print|fn|pub|use|match|struct|enum|int|float|double|void|auto|select|where|join|group|by|case|when|end)\b|\b\d+(?:\.\d+)?\b)/gi;
  return value.split(pattern).map((part,i) => i%2 ? <span key={i} className={'paste-token-' + (/^[#/]/.test(part) ? 'comment' : /^["']/.test(part) ? 'string' : /^\d/.test(part) ? 'number' : 'keyword')}>{part}</span> : part);
}

export const PastedMarkdown = memo(function PastedMarkdown({doc}:{doc:ReadingDocument}) {
  const formulas = new Map<string,ReturnType<typeof previewWikiFormula>>();
  const definitions = new Map<string,string>();
  for (const node of doc.root.children ?? []) {
    if (node.type === 'definition' && node.identifier && node.url && !definitions.has(node.identifier))
      definitions.set(node.identifier,node.url);
  }
  function render(node:ReadingNode, key:number):ReactNode {
    // Tables render their children once with their column alignment below.
    const kids = node.type === 'table' ? undefined : node.children?.map(render);
    const leaves = () => readingRuns(node, doc).map(run => {
      if (run.display === undefined) return <span key={run.start} {...offsets(run)}>{node.type === 'code' ? tokens(run.value) : run.value}</span>;
      const id = String(run.display)+run.value;
      let math = formulas.get(id);
      if (!math) { math = previewWikiFormula(run.value, run.display, true); formulas.set(id, math); }
      const cls = run.display ? 'paste-math paste-display' : 'paste-math';
      // Only KaTeX output (trust disabled) may enter the DOM as HTML.
      return 'html' in math
        ? <span key={run.start} {...offsets(run)} className={cls} role="math" aria-label={run.value} dangerouslySetInnerHTML={{__html:math.html}}/>
        : <code key={run.start} {...offsets(run)} className={cls+' paste-error'}>{doc.raw.slice(run.start,run.end)}</code>;
    });
    switch(node.type) {
      case 'text': case 'html': case 'image': case 'imageReference': return <Fragment key={key}>{leaves()}</Fragment>;
      case 'heading': return createElement('h'+node.depth, {key,'data-paste-heading':node.position.start.offset},kids);
      case 'paragraph': return <p key={key}>{kids}</p>;
      case 'strong': return <strong key={key}>{kids}</strong>;
      case 'emphasis': return <em key={key}>{kids}</em>;
      case 'delete': return <del key={key}>{kids}</del>;
      case 'break': return <br key={key}/>;
      case 'thematicBreak': return <hr key={key}/>;
      case 'blockquote': return <blockquote key={key}>{kids}</blockquote>;
      case 'list': return node.start != null ? <ol start={node.start} key={key}>{kids}</ol> : <ul key={key}>{kids}</ul>;
      case 'listItem': return <li key={key}>{kids}</li>;
      case 'link': case 'linkReference': {
        const url = node.url ?? definitions.get(node.identifier || '');
        return url && /^https?:\/\//i.test(url) ? <a key={key} href={url} target="_blank" rel="noopener noreferrer">{kids}</a> : <Fragment key={key}>{kids}</Fragment>;
      }
      case 'inlineCode': return <code key={key}>{leaves()}</code>;
      case 'code': return <pre key={key}><code>{leaves()}</code></pre>;
      case 'table': {
        const rows = node.children?.map((row,i) => {
          const Cell = i ? 'td' : 'th';
          return <tr key={i}>{row.children?.map((cell,j) => <Cell key={j} style={{textAlign:node.align?.[j] || undefined}}>{cell.children?.map(render)}</Cell>)}</tr>;
        });
        return <div className="paste-table" key={key}><table><thead>{rows?.[0]}</thead><tbody>{rows?.slice(1)}</tbody></table></div>;
      }
      default: return <Fragment key={key}>{kids}</Fragment>;
    }
  }
  return <div className="paste-prose">{doc.root.children?.map(render)}</div>;
});
