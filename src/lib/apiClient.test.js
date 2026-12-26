import {describe,expect,it} from 'vitest';
import {api,assertApiDestination,setApiAccessors} from './apiClient';

describe('API destination guard',()=>{
 it('accepts only paths on the configured API before adding bearer headers',async()=>{
  const base=api.defaults.baseURL;
  expect(()=>assertApiDestination({baseURL:base,url:'/mikrotik/servers'},base)).not.toThrow();
  for(const url of ['https://untrusted.example/api','//untrusted.example/api','/\\untrusted.example','/%2e%2e/private','/../private','/bad\npath','/bad%00']){
   expect(()=>assertApiDestination({baseURL:base,url},base)).toThrow('Invalid API request destination');
  }
  expect(()=>assertApiDestination({baseURL:'https://untrusted.example',url:'/anything'},base)).toThrow();
  let called=0;
  const adapter=async config=>{called++;return {data:{ok:true},status:200,statusText:'OK',headers:{},config};};
  setApiAccessors({getAccessToken:()=> 'fixture-token',getIspId:()=> 'fixture-tenant'});
  try{
   await expect(api.get('https://untrusted.example/api',{adapter})).rejects.toThrow('Invalid API request destination');
   await expect(api.get('/anything',{baseURL:'https://untrusted.example',adapter})).rejects.toThrow('Invalid API request destination');
   expect(called).toBe(0);
   await api.get('/health',{adapter});expect(called).toBe(1);
  }finally{setApiAccessors({getAccessToken:()=>null,getIspId:()=>null});}
 });
});
