import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { auth,t } from '../client.js';
import { stages } from './model.js';

export function useFlow(pageVisible,board,playing) {
  return createFlowController(pageVisible,board,playing,inject('flowSource',null),useRouter());
}

function createFlowController(pageVisible,board,playing,source,router) {
  const info=shallowRef(null),recent=shallowRef(null),opened=ref(false),pulse=ref(false);
  const offline=ref(false),phase=ref(''),failed=ref(false),notice=ref('');
  let timer,flashTimer,lastFlash=0,version=0,loading=false;

  const running=computed(()=>!!phase.value&&!failed.value);
  const orbit=computed(()=>!offline.value&&(!info.value?.total||info.value.online>0));
  const ready=computed(()=>!!source&&auth.status==='signed-in');
  const activeIndex=computed(()=>stages.indexOf(phase.value));
  function mark(id) {
    const pos=stages.indexOf(id);
    return pos<0||pos>activeIndex.value?'':pos<activeIndex.value?'done':failed.value?'error':'active';
  }
  function traced(link) {
    const pos=stages.indexOf(link.to);
    return pos>0&&pos<=activeIndex.value&&stages[pos-1]===link.from;
  }
  async function refresh(){
    if(loading||!ready.value||!board.value||!pageVisible.value||opened.value)return;
    const token=version;
    loading=true;
    const [status,result]=await Promise.allSettled([Promise.resolve().then(source.summary),Promise.resolve().then(source.latest)]);
    if(token!==version)return;
    loading=false;
    if(opened.value)return;
    offline.value=status.status==='rejected';
    if(result.status==='fulfilled')recent.value=result.value;
    if(offline.value){ info.value=null;return; }
    const next=status.value;
    if(playing.value&&next.online&&info.value&&next.signal&&next.signal!==info.value.signal&&Date.now()-lastFlash>7500){
      pulse.value=true;
      lastFlash=Date.now();
      flashTimer=setTimeout(()=>{pulse.value=false;},1150);
    }
    info.value=next;
  }
  function reset(){
    version++;loading=false;notice.value='';opened.value=false;phase.value='';failed.value=false;
    info.value=null;recent.value=null;offline.value=false;
  }
  watch(ready,reset);
  watch([ready,pageVisible,board],refresh,{flush:'post'});
  onMounted(()=>{
    if(!source)return;
    refresh();
    timer=setInterval(refresh,source.interval);
    window.addEventListener('iot:synced',refresh);
  });
  onBeforeUnmount(()=>{
    version++;clearTimeout(flashTimer);clearInterval(timer);
    window.removeEventListener('iot:synced',refresh);
  });
  function pick(){
    source.begin?.();
    notice.value='';opened.value=true;
  }
  function close(){
    opened.value=false;phase.value='';failed.value=false;
    refresh();
  }
  async function reopen(){
    notice.value='';
    try{await router.push(source.reopen(recent.value));}
    catch{ notice.value=t('Үр дүн олдсонгүй. Хэмжилтээ дахин сонгоно уу.','Result unavailable. Select your measurement again.');refresh(); }
  }
  function progress(stage,error=false){
    phase.value=stage;failed.value=error;
  }
  return {info,recent,offline,orbit,pulse,opened,ready,notice,mark,traced,pick,close,reopen,progress,running};
}
