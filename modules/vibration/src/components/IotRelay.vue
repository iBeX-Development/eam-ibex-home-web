<script setup>
import {ref,onBeforeUnmount} from 'vue';
import {t} from '../client.js';
import {iot,explain} from '../iot-client.js';
import {forwardLines} from '../iot-relay.js';
const props=defineProps({device:Object,disabled:Boolean});
const emit=defineEmits(['lock','received']);
const supported=typeof window.showOpenFilePicker==='function' && window.isSecureContext;
const filename=ref(''),error=ref(''),reading=ref(false),confirmed=ref(0),duplicates=ref(0),last=ref('');
const rejected=ref(0),lastProblem=ref('');
let timer,controller;
function stop(){
  clearTimeout(timer);
  controller?.abort();
  reading.value=false;
  emit('lock',false);
}
onBeforeUnmount(stop);
async function start(){
  if(reading.value)return;
  const device=props.device;
  error.value='';filename.value='';confirmed.value=duplicates.value=rejected.value=0;lastProblem.value='';last.value='';
  controller=new AbortController();
  const cursor={offset:0},signal=controller.signal;
  reading.value=true;emit('lock',true);
  try{
    const [handle]=await window.showOpenFilePicker({multiple:false,types:[{description:'iBeX IoT JSONL',accept:{'application/json':['.jsonl','.ndjson']}}]});
    if(signal.aborted)return;
    filename.value=handle.name;
    const send=async packet=>{
      if((packet.device_id||packet.devEUI||packet.devEui)!==device.deviceId || (packet.gateway_id!=null && packet.gateway_id!==device.gatewayId))
        throw new Error('DEVICE_MISMATCH');
      const reply=await iot('relay',{id:device.id,packet});
      if(reply.accepted && reply.id){
        if(reply.duplicate)duplicates.value++;
        else confirmed.value++;
      }
      return reply;
    };
    async function tick(){
      if(signal.aborted)return;
      try{
        const file=await handle.getFile();
        const n=await forwardLines(file,cursor,signal,send,(number,e)=>{
          rejected.value++;
          lastProblem.value='#'+number+' · '+explain(e);
        });
        if(signal.aborted)return;
        if(n)emit('received');
        last.value=new Date().toLocaleTimeString();
        timer=setTimeout(tick,n===50?500:5000);
      }catch(e){
        if(signal.aborted)return;
        if(e.name==='NotReadableError'){
          timer=setTimeout(tick,5000);
          return;
        }
        error.value=explain(e);stop();emit('received');
      }
    }
    await tick();
  }catch(e){
    if(e.name!=='AbortError')error.value=explain(e);
    stop();
  }
}
</script>
<template>
  <details :open="reading||!!error">
    <summary>{{ t('JSONL файлаас автоматаар дамжуулах','Forward new JSONL readings') }} {{ reading?' · '+t('Ажиллаж байна','Running'):'' }}</summary>
    <div class="stack">
      <p>{{ t('Талбайн компьютер дээр','On the field PC run') }} <code>py -3 agent.py mirror live.jsonl</code></p>
      <p>{{ t('Сонгосон файлын бүтэн мөрүүдийг эхнээс нь уншиж энэ мэдрэгч рүү илгээнэ. Дараа нь 5 секунд тутамд шинэ мөрийг шалгана. Хуудас хаахад дамжуулалт зогсоно. Эх файл өөрчлөгдөхгүй.','Send complete lines of the selected file to this sensor from the beginning, then check every 5 seconds. Leaving this page stops forwarding. The source is read only.') }}</p>
      <div class="row" v-if="supported">
        <button v-if="!reading" class="btn small" :disabled="disabled" @click="start">{{ t('Файл сонгож эхлүүлэх','Choose file and start') }}</button>
        <button v-else class="btn small" @click="stop">{{ t('Дамжуулалтыг зогсоох','Stop forwarding') }}</button>
        <span v-if="filename">{{ filename }} · {{ t('Шинэ','New') }} {{ confirmed }} · {{ t('Давхардсан','Duplicates') }} {{ duplicates }} · {{ last }}</span>
      </div>
      <p v-else class="muted">{{ t('Энэ хөтөч автомат уншилтыг дэмжихгүй байна. «Нөхөн оруулах» сонголтыг ашиглана уу.','File watching is unavailable in this browser. Use Replay.') }}</p>
      <p v-if="rejected" class="flash warn">{{ t('Алдаатай мөр','Rejected lines') }} · {{ rejected }} · {{ lastProblem }}</p>
      <p v-if="error" role="alert"  class="flash error">{{ error }}</p>
    </div>
  </details>
</template>
