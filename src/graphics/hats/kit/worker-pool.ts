type Job={type:string;args:unknown;transfer:Transferable[];resolve:(result:unknown)=>void;reject:(error:Error)=>void};
type Reply={id:number;result?:unknown;error?:string};

/**
 * A small job queue over a fixed set of build workers. Each hat's build worker answers
 * `{id, type, args}` with `{id, result}` or `{id, error}`, transferring its typed arrays.
 * `setup`, if given, is posted to each worker once before its first job.
 */
export class WorkerPool {
  private readonly workers:Worker[];
  private readonly idle:Worker[];
  private readonly queue:Job[]=[];
  private readonly pending=new Map<number,Job>();
  private seq=0;

  constructor(spawn:()=>Worker,count:number,setup?:unknown) {
    this.workers=Array.from({length:count},spawn);
    if(setup!==undefined)for(const worker of this.workers)worker.postMessage(setup);
    this.idle=[...this.workers];
    for(const worker of this.workers) {
      worker.onmessage=(event:MessageEvent<Reply>)=>{
        const {id,result,error}=event.data,job=this.pending.get(id);
        this.pending.delete(id);this.idle.push(worker);this.pump();
        if(!job)return;
        if(error)job.reject(new Error(error)); else job.resolve(result);
      };
      worker.onerror=event=>this.fail(new Error(event.message||'A hat build worker failed'));
      worker.onmessageerror=()=>this.fail(new Error('A hat build worker returned an unreadable message'));
    }
  }

  /** Queue a job; the result's shape is the worker's contract for `type`. */
  run<T>(type:string,args:unknown,transfer:Transferable[]=[]):Promise<T> {
    return new Promise<T>((resolve,reject)=>{
      this.queue.push({type,args,transfer,resolve:resolve as (result:unknown)=>void,reject});this.pump();
    });
  }

  private pump() {
    while(this.idle.length&&this.queue.length) {
      const worker=this.idle.pop()!,job=this.queue.shift()!,id=++this.seq;
      this.pending.set(id,job);
      worker.postMessage({id,type:job.type,args:job.args},job.transfer);
    }
  }

  private fail(error:Error) {
    for(const job of this.pending.values())job.reject(error);
    for(const job of this.queue)job.reject(error);
    this.pending.clear();this.queue.length=0;
  }

  dispose() {for(const worker of this.workers)worker.terminate();}
}

/** Leave a core for the page; the reference's own bound on workers. */
export function buildWorkerCount() {
  return Math.max(2,Math.min(12,(globalThis.navigator?.hardwareConcurrency||8)-1));
}
