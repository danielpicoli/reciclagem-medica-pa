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
  const collection='trainingDec2026';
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
    const {participant:p,answers,finished,attested}=window.trainingState();
    if(!p||!finished||!attested)return message('submissionStatus','Conclua os três casos e confirme a declaração.');
    if(saving)return;
    const current=auth.currentUser;
    if(!current || !current.emailVerified || current.email!==p.email){dialog(p.email,save);return;}
    saving=true;$('submitCompletion').disabled=true;message('submissionStatus','Enviando…');
    try{
      const ref=dbLib.doc(db,collection,current.uid);
      const payload={...p,answers,attested,submittedAt:dbLib.serverTimestamp()};
      const state=await dbLib.runTransaction(db,async txn=>{
        const existing=await txn.get(ref);
        if(existing.exists())return 'already';
        txn.set(ref,payload);return 'new';
      });
      message('submissionStatus',state==='new'?'Registro e respostas salvos. A coordenação poderá consultá-los.':'Já existe um registro de conclusão para este e-mail.');
    }catch{
      message('submissionStatus','Não foi possível confirmar o envio. O registro não foi marcado como concluído aqui; tente novamente.');
      $('submitCompletion').disabled=false;
    }finally{saving=false;}
  }
  $('submitCompletion').onclick=save;
  function esc(x){let s=String(x??'');if(/^[\s\t\r\n]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
  async function download(){
    if(!auth.currentUser?.emailVerified){dialog('',download);return;}
    $('exportCsv').disabled=true;message('adminStatus','Consultando registros…');
    try{
      const docs=await dbLib.getDocsFromServer(dbLib.query(dbLib.collection(db,collection),dbLib.orderBy('submittedAt','desc')));
      const rows=[['Nome completo','CRM/UF','E-mail','Telefone','Unidade','Sinais de alerta','Sepse','Cetoacidose','Envio (São Paulo)']];
      docs.forEach(d=>{const x=d.data();rows.push([x.name,x.crm,x.email,x.phone,x.unit,...x.answers.map(i=>'ABC'[i]),x.submittedAt.toDate().toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})]);});
      const out=new Blob(['\ufeff',rows.map(row=>row.map(esc).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
      const url=URL.createObjectURL(out),a=document.createElement('a');a.href=url;a.download='reciclagem-registros.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
      message('adminStatus',docs.size+' registro(s) exportado(s).');
    }catch(e){message('adminStatus',e.code==='permission-denied'?'A conta não tem permissão de coordenação.':'Não foi possível consultar o banco agora.');}
    finally{$('exportCsv').disabled=false;}
  }
  $('exportCsv').onclick=download;
  $('logout').onclick=async()=>{await al.signOut(auth);message('adminStatus','Sessão encerrada.');};
}
setup().catch(()=>{
  $('submitCompletion').disabled=true;$('exportCsv').disabled=true;
  message('submissionStatus','A gravação está indisponível. Nenhum registro foi enviado.');
  message('adminStatus','O banco da reciclagem ainda não está disponível.');
});
