import {config} from './firebase-config.js';

const $=id=>document.getElementById(id);
const message=(el,text)=>{$(el).textContent=text;};
const adminMode=location.hash==='#coordenacao';
if(adminMode){$('entry').hidden=true;$('admin').hidden=false;}
$('closeAuth').onclick=()=>$('auth').close();

async function setup(){
  if(!config?.projectId || config.projectId==='censo-bosque')throw new Error('missing separate project configuration');
  const prefix='https://www.gstatic.com/firebasejs/13.5.1/firebase-';
  const [applib,al,dbLib]=await Promise.all(['app','auth','firestore'].map(x=>import(prefix+x+'.js')));
  const app=applib.initializeApp(config);
  const auth=al.getAuth(app), db=dbLib.getFirestore(app);
  await al.setPersistence(auth,al.browserSessionPersistence);
  const legacy='trainingDec2026', collection='courseCompletions', courses='publishedCourses';
  const labels={'sinais-alerta':'Sinais de deterioração','sepse':'Protocolo de sepse','cetoacidose':'Cetoacidose diabética'};
  async function loadCourses(){const q=await dbLib.getDocsFromServer(dbLib.collection(db,courses));return q.docs.map(d=>({id:d.id,...d.data()}));}
  if(!adminMode)loadCourses().then(window.trainingCatalog).catch(()=>{});
  let afterAuth=null, pending=false;
  function dialog(email,fn){afterAuth=fn;$('authEmail').value=email||'';$('authEmail').readOnly=!adminMode;$('authPassword').value='';message('authStatus','');$('auth').showModal();}
  const authFallback='Não foi possível acessar. Confira o e-mail e a senha ou use a opção de redefinição.';
  async function authAction(fn){
    if(pending)return;pending=true;
    for(const id of ['login','signup','resetPass'])$(id).disabled=true;
    try{await fn();}catch{message('authStatus',authFallback);}finally{
      $('authPassword').value='';pending=false;
      for(const id of ['login','signup','resetPass'])$(id).disabled=false;
    }
  }
  $('authForm').onsubmit=e=>{e.preventDefault();authAction(async()=>{
    const email=$('authEmail').value.trim().toLowerCase(), pw=$('authPassword').value;
    if(!pw)return message('authStatus','Informe a senha.');
    const {user}=await al.signInWithEmailAndPassword(auth,email,pw);await user.reload();
    if(!user.emailVerified){message('authStatus','Confirme o link de verificação no e-mail. Se necessário, crie a conta uma vez; confira também o spam.');return;}
    await user.getIdToken(true);$('auth').close();await afterAuth?.();
  });};
  $('signup').onclick=()=>authAction(async()=>{
    if(!$('authEmail').reportValidity())return;
    const pw=$('authPassword').value;
    if(pw.length<10)return message('authStatus','Crie uma senha exclusiva com pelo menos 10 caracteres.');
    const {user}=await al.createUserWithEmailAndPassword(auth,$('authEmail').value.trim().toLowerCase(),pw);
    await al.sendEmailVerification(user);message('authStatus','Link enviado. Após confirmar seu e-mail, volte aqui e clique em Entrar.');
  });
  $('resetPass').onclick=()=>authAction(async()=>{
    if(!$('authEmail').reportValidity())return;
    await al.sendPasswordResetEmail(auth,$('authEmail').value.trim().toLowerCase());
    message('authStatus','Se o e-mail estiver cadastrado, você receberá o link.');
  });
  let saving=false;
  async function save(){
    const {participant:p,course,answer,attested}=window.trainingState();
    if(!p||!course||!Number.isInteger(answer)||!attested)return message('submissionStatus','Responda ao caso e confirme a declaração deste curso.');
    if(saving)return;
    const current=auth.currentUser;
    if(!current || !current.emailVerified || current.email!==p.email){dialog(p.email,save);return;}
    saving=true;$('submitCompletion').disabled=true;message('submissionStatus','Enviando…');
    try{
      const ref=dbLib.doc(db,collection,course+'__'+current.uid);
      const payload={...p,course,answer,uid:current.uid,attested,submittedAt:dbLib.serverTimestamp()};
      const state=await dbLib.runTransaction(db,async txn=>{
        const existing=await txn.get(ref);
        if(existing.exists())return 'already';
        txn.set(ref,payload);return 'new';
      });
      window.trainingSaved(course,state==='new'?'Curso finalizado. Registro salvo para a coordenação.':'Este curso já está registrado para seu e-mail.');
    }catch{
      message('submissionStatus','Não foi possível confirmar o envio. O registro não foi marcado como concluído aqui; tente novamente.');
      if(window.trainingState().course===course)$('submitCompletion').disabled=false;
    }finally{saving=false;}
  }
  $('submitCompletion').onclick=save;
  function esc(x){let s=String(x??'');if(/^[\s\t\r\n]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
  async function download(){
    if(!auth.currentUser?.emailVerified){dialog('',download);return;}
    $('exportCsv').disabled=true;message('adminStatus','Consultando registros…');
    try{
      const list=name=>dbLib.getDocsFromServer(dbLib.query(dbLib.collection(db,name),dbLib.orderBy('submittedAt','desc')));
      const [docs,old,custom]=await Promise.all([list(collection), list(legacy),loadCourses()]);
      const titles={...labels,...Object.fromEntries(custom.map(m=>[m.id,m.title]))};
      const rows=[['Curso','Nome completo','CRM/UF','E-mail','Telefone','Unidade','Resposta final','Envio (São Paulo)']];
      const convert=x=>x.submittedAt.toDate().toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
      docs.forEach(d=>{const x=d.data();rows.push([titles[x.course]||x.course,x.name,x.crm,x.email,x.phone,x.unit,'ABC'[x.answer],convert(x)]);});
      old.forEach(d=>{const x=d.data();rows.push(['Reciclagem anterior (3 módulos)',x.name,x.crm,x.email,x.phone,x.unit,x.answers.map(i=>'ABC'[i]).join(' / '),convert(x)]);});
      const out=new Blob(['\ufeff',rows.map(row=>row.map(esc).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
      const url=URL.createObjectURL(out),a=document.createElement('a');a.href=url;a.download='reciclagem-registros.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
      message('adminStatus',(docs.size+old.size)+' registro(s) exportado(s).');
    }catch(e){message('adminStatus',e.code==='permission-denied'?'A conta não tem permissão de coordenação.':'Não foi possível consultar o banco agora.');}
    finally{$('exportCsv').disabled=false;}
  }
  let publishing=false;
  async function publish(form){
    if(publishing)return;
    if(!auth.currentUser?.emailVerified){dialog('',()=>publish(form));return;}
    const f=new FormData(form), clean=k=>String(f.get(k)??'').trim();
    const model={title:clean('title'),lead:clean('lead'),body:clean('body'),question:clean('question'),options:['a','b','c'].map(clean),correct:Number(clean('correct')),feedback:clean('feedback'),createdAt:dbLib.serverTimestamp()};
    if(model.title.length<4||model.body.length<15||model.question.length<8||!model.lead||!model.feedback||new Set(model.options).size!==3||model.options.some(v=>!v)||clean('correct')===''){message('courseAdminStatus','Revise o conteúdo e use três alternativas distintas.');return;}
    publishing=true;const b=form.querySelector('button[type="submit"]');b.disabled=true;
    try{await dbLib.addDoc(dbLib.collection(db,courses),model);form.reset();message('courseAdminStatus','Curso publicado no catálogo.');}
    catch(e){message('courseAdminStatus',e.code==='permission-denied'?'A conta atual não pode publicar cursos.':'Não foi possível confirmar a publicação.');}
    finally{publishing=false;b.disabled=false;}
  }
  $('courseForm').onsubmit=e=>{e.preventDefault();publish(e.currentTarget);};
  $('exportCsv').onclick=download;
  $('logout').onclick=async()=>{await al.signOut(auth);message('adminStatus','Sessão encerrada.');};
}
setup().catch(()=>{
  $('submitCompletion').disabled=true;$('exportCsv').disabled=true;
  message('submissionStatus','A gravação está indisponível. Nenhum registro foi enviado.');
  message('adminStatus','O banco da reciclagem ainda não está disponível.');
});
