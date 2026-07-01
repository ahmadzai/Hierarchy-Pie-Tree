// Mirror of buildTree() from src/visual.ts (the fix), in plain JS, with an
// assertion against the OLD name-keyed approach that lost value.

function toNumber(v){ if(v==null) return 0; const n=typeof v==='number'?v:parseFloat(String(v)); return isNaN(n)?0:n; }

// FIXED algorithm: composite path key + SUM
function buildTreeFixed(categories, measure){
  const rows = categories[0].length;
  const root = {name:'Total', key:'', value:0, children:new Map(), childList:[]};
  for(let i=0;i<rows;i++){
    const v=toNumber(measure[i]); root.value+=v;
    let node=root, path='';
    for(let c=0;c<categories.length;c++){
      const raw=categories[c][i];
      const label=(raw==null||raw==='')?'(Blank)':String(raw);
      path+='||'+label;
      let child=node.children.get(path);
      if(!child){child={name:label,key:path,value:0,children:new Map(),childList:[]};node.children.set(path,child);node.childList.push(child);}
      child.value+=v; node=child;
    }
  }
  return root;
}

// OLD (buggy) algorithm: key children by NAME, skip if name already seen (no sum)
function buildTreeBuggy(categories, measure){
  const rows = categories[0].length;
  const root = {name:'Total', value:0, byName:new Map(), childList:[]};
  for(let i=0;i<rows;i++){
    const v=toNumber(measure[i]);
    let node=root;
    for(let c=0;c<categories.length;c++){
      const label=String(categories[c][i]);
      let child=node.byName.get(label);
      if(!child){child={name:label,value:v,byName:new Map(),childList:[]};node.byName.set(label,child);node.childList.push(child);}
      // BUG: if the name was already seen at this parent, the value is NOT added
      node=child;
    }
  }
  // buggy root total = sum of distinct-name leaves it actually recorded
  const sumLeaves=(n)=> n.childList.length? n.childList.reduce((a,c)=>a+sumLeaves(c),0): n.value;
  root.value=sumLeaves(root);
  return root;
}

// --- Synthetic data: same parent, two children sharing a display NAME ---
const Parent = ['P1','P1','P1','P1','P2','P2'];
// "Alpha" appears twice under P1 (two distinct rows, same display name)
const Child  = ['Alpha','Alpha','Bravo','Charlie','Delta','Delta'];
const Util   = [ 100,    50,     30,     20,        40,     60 ];

const trueTotal = Util.reduce((a,b)=>a+b,0);
const fixed = buildTreeFixed([Parent,Child], Util);
const buggy = buildTreeBuggy([Parent,Child], Util);

console.log('True grand total (matrix):', trueTotal);
console.log('FIXED visual root total   :', fixed.value, fixed.value===trueTotal?'  ✓ matches':'  ✗');
console.log('BUGGY visual root total   :', buggy.value, '  (drops the duplicate-named sibling: lost', trueTotal-buggy.value+')');

// The two same-named "Alpha" rows under P1 merge into one node, but BOTH values are
// summed into it (100 + 50 = 150) — so the total stays correct.
const p1 = fixed.childList.find(c=>c.name==='P1');
const alpha = p1.childList.filter(c=>c.name==='Alpha');
console.log('\nFixed tree, P1 children:', p1.childList.map(c=>`${c.name}=${c.value}`).join(', '));
console.log('P1 "Alpha" node value:', alpha.reduce((a,c)=>a+c.value,0), '(from', alpha.length, 'node)');

// also: aggregation invariant — every parent equals sum of its children
function checkInvariant(n){
  if(!n.childList.length) return true;
  const s=n.childList.reduce((a,c)=>a+c.value,0);
  const ok=Math.abs(s-n.value)<1e-9 && n.childList.every(checkInvariant);
  if(!ok) console.log('  INVARIANT FAIL at', n.name, n.value, 'vs', s);
  return ok;
}
console.log('\nParent==sum(children) invariant holds:', checkInvariant(fixed) ? '✓' : '✗');
