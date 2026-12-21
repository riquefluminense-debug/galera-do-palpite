/* Ordenação de jogos com IDs do banco preservados e trava no primeiro bilhete. */
(function(){
  'use strict';
  const original = window.supabaseRequest;
  if(typeof original !== 'function') return;
  let meta = new Map(), ordenacaoIniciada = false;
  const key = v => String(v);
  function atualizarMeta(rows){
    if(Array.isArray(rows)) meta = new Map(rows.map(r=>[key(r.id),r]));
  }
  function ordenar(rows){
    const ranks = new Map();
    for(const [id,r] of meta){
      if(Array.isArray(r.ordem_jogos)) ranks.set(id,new Map(r.ordem_jogos.map((j,i)=>[key(j),i])));
    }
    // Preserva a ordem de todos os jogos sem configuração; jogos novos vão ao final.
    const groups=new Map();
    rows.forEach(j=>{const id=key(j.rodada_id);if(!groups.has(id))groups.set(id,[]);groups.get(id).push(j);});
    for(const [id,list] of groups){
      const rank=ranks.get(id);if(!rank)continue;
      list.sort((a,b)=>(rank.get(key(a.id))??Infinity)-(rank.get(key(b.id))??Infinity));
    }
    return [...groups.values()].flat();
  }
  window.supabaseRequest=async function(tabela,metodo='GET',dados=null,query=''){
    if(tabela==='jogos'&&metodo==='GET'&&query.includes('order=id.asc')){
      // Mesmo na primeira carga, quando a leitura de rodadas já começou antes deste módulo.
      ordenacaoIniciada=true;
      const rows=await original(tabela,metodo,dados,query);
      atualizarMeta(await original('rodadas','GET',null,'?select=*&order=created_at.desc'));
      return ordenar(rows);
    }
    if(tabela==='bilhetes'&&metodo==='POST'&&dados){
      const info=meta.get(key(dados.rodada_id));
      if(info && Object.prototype.hasOwnProperty.call(info,'ordem_jogos')){
        const r=rodadas.find(x=>key(x.id)===key(dados.rodada_id));
        const lista=(r?.jogos||[]).map(j=>j.dbId);
        if(Array.isArray(info.ordem_jogos)&&(!lista.length||lista.some(id=>id==null))){
          alert('Atualize a página antes de emitir o bilhete.');
          throw Error('A ordem dos jogos precisa ser recarregada.');
        }
        if(lista.length&&lista.every(id=>id!=null)) dados={...dados,ordem_jogos_snapshot:lista.map(key)};
      }
    }
    return original(tabela,metodo,dados,query);
  };
  const root=document.getElementById('adminJogos');
  if(!root)return;
  function el(tag,cls,text){
    const x=document.createElement(tag);if(cls)x.className=cls;if(text!=null)x.textContent=text;return x;
  }
  function botao(text,cb){
    const b=el('button','',text);b.type='button';b.addEventListener('click',cb);return b;
  }
  const idRodada=()=>key(rodadaAtualId);
  function estado(){
    const r=rodadas.find(x=>key(x.id)===idRodada());
    const m=meta.get(idRodada());
    return {r,m,lock:!!(m?.ordem_bloqueada||r?.bilhetes?.length||bilhetes?.length),ready:!!m&&Object.prototype.hasOwnProperty.call(m,'ordem_jogos')};
  }
  function instalar(){
    if(!adminLiberado || root.querySelector('.gdp-order-toolbar') || !root.querySelector('.resultado-toolbar'))return;
    const bar=el('div','gdp-order-toolbar');
    const st=estado();
    const btn=botao('↕ Organizar jogos',()=>abrir(bar));btn.disabled=!st.ready||st.lock;
    const msg=el('small','',!st.ready?'A organização será habilitada após a atualização do banco.':st.lock?'🔒 Ordem bloqueada: já existe bilhete nesta rodada.':'Arraste os jogos ou use as setas antes de emitir bilhetes.');
    bar.append(btn,msg);root.insertBefore(bar,root.querySelector('.resultado-toolbar').nextSibling);
  }
  async function abrir(bar){
    const id=idRodada();
    if(root.querySelector('.gdp-order-panel'))return;
    // Recarrega para obter IDs reais inclusive de partidas recém-adicionadas.
    try{await carregarRodadasSupabase(id);}catch(e){alert('Não foi possível atualizar os jogos.');return;}
    if(id!==idRodada())return;
    instalar();bar=root.querySelector('.gdp-order-toolbar');
    const st=estado();
    if(!bar||!st.ready||st.lock){alert('A ordem não pode ser alterada nesta rodada.');return;}
    let list=[...(st.r?.jogos||[])];
    if(list.length<2||list.some(j=>j.dbId==null)){alert('Atualize a página para obter os IDs dos jogos.');return;}
    const initial=list.map(j=>key(j.dbId)).join(',');
    const panel=el('section','gdp-order-panel');
    panel.append(el('b','','Organizar jogos — '+st.r.nome),el('p','','Arraste uma partida ou use ↑ e ↓. A numeração será atualizada quando salvar.'));
    const rows=el('div','');const actions=el('div','gdp-order-actions');
    let drag=null,busy=false;
    const save=botao('Salvar ordem dos jogos',salvar);
    const cancel=botao('Cancelar',()=>panel.remove());
    actions.append(save,cancel);
    panel.append(rows,actions);bar.after(panel);
    function mover(from,to){
      if(busy||from===to||from<0||to<0||to>=list.length)return;
      list.splice(to,0,list.splice(from,1)[0]);render();
    }
    function render(){
      rows.replaceChildren();
      list.forEach((j,i)=>{
        const row=el('div','gdp-order-row');row.draggable=!busy;
        row.append(el('span','gdp-order-handle','⠿'),el('span','gdp-order-position',i+1),el('span','gdp-order-label',j.casa+' X '+j.fora+' • '+(j.data||'')));
        const up=botao('↑',()=>mover(i,i-1)),down=botao('↓',()=>mover(i,i+1));up.disabled=busy||i===0;down.disabled=busy||i===list.length-1;
        up.setAttribute('aria-label','Subir jogo '+(i+1));down.setAttribute('aria-label','Descer jogo '+(i+1));row.append(up,down);
        row.addEventListener('dragstart',e=>{drag=i;row.classList.add('gdp-dragging');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',key(j.dbId));});
        row.addEventListener('dragover',e=>{if(drag==null||busy)return;e.preventDefault();row.classList.add('gdp-drop');});
        row.addEventListener('dragleave',()=>row.classList.remove('gdp-drop'));
        row.addEventListener('drop',e=>{e.preventDefault();if(drag!=null)mover(drag,i);drag=null;});
        row.addEventListener('dragend',()=>{drag=null;row.classList.remove('gdp-dragging','gdp-drop');});
        rows.append(row);
      });
      save.disabled=busy||list.map(j=>key(j.dbId)).join(',')===initial;cancel.disabled=busy;
    }
    async function salvar(){
      if(busy||id!==idRodada())return;
      if(!confirm('Salvar a nova ordem? O primeiro bilhete emitido bloqueará novas mudanças.'))return;
      busy=true;render();
      try{
        let token=localStorage.getItem('adminToken');
        if(!token&&typeof cpAutenticar==='function'){await cpAutenticar();token=campeoesToken;}
        if(!token)throw Error('Entre novamente como administrador.');
        const resp=await fetch(API_URL+'/admin/jogos/ordem',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({rodada_id:id,ordem:list.map(j=>key(j.dbId))})});
        const data=await resp.json().catch(()=>({}));
        if(!resp.ok||!data.ok)throw Error(data.erro||'O servidor não confirmou a mudança.');
        await carregarRodadasSupabase(id);
        renderRodadas();renderTicket();renderAdmin();renderRankingPublico();
        alert('Ordem dos jogos atualizada!');
      }catch(e){alert('Não foi possível salvar: '+e.message);busy=false;render();}
    }
    render();
  }
  new MutationObserver(instalar).observe(root,{childList:true,subtree:true});
  instalar();
  // Se a primeira leitura terminou antes deste módulo, atualiza sem alterar a rodada selecionada.
  if(!ordenacaoIniciada) window.addEventListener('load',()=>{if(!ordenacaoIniciada) carregarRodadasSupabase(rodadaAtualId);},{once:true});
})();
