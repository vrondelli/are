// Disposable zero-model protocol worker. Never a Codex executable/native pin.
const mode=process.argv[2]??'good',threadId=process.argv[3]??'held-thread';let buffer='', initializeCount=0, initializedCount=0;
const reply=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');
if (mode === 'joined-reconnect-partial-io') process.on('SIGUSR1', () => process.stdout.write('{'));
if (mode === 'joined-adopt-unsolicited') process.on('SIGUSR1', () => process.stdout.write(JSON.stringify({
  jsonrpc: '2.0', id: 'unsolicited-tool', method: 'item/commandExecution/requestApproval', params: {command: 'never execute'}}) + '\n'));
process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{buffer+=chunk;let end;
  while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line)continue;
    const msg=JSON.parse(line);
    if(msg.method==='initialize'){
      initializeCount++;
      if(mode==='initialize-timeout')continue;
      if(mode.startsWith('initialize-coalesced-')){
        const result={userAgent:msg.params.clientInfo.name+'/'+(mode.endsWith('wrong-version')?'wrong':'0.162.0-alpha.17.2')};
        const notification=mode.endsWith('tool')
          ? {id:'private-tool-id',method:'item/commandExecution/requestApproval',params:{command:'never execute'}}
          : {method:mode.endsWith('unknown')?'private/unknown':'mcpServer/startupStatus/updated',
            params:{name:'fixture',status:'starting'}};
        // One actual pipe write: the response and following notification are
        // processed before the awaiting initialize continuation can run.
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,result})+'\n'
          +JSON.stringify({jsonrpc:'2.0',...notification})+'\n');continue;
      }
      reply(msg.id,{userAgent:msg.params.clientInfo.name+'/'+(mode==='version-drift'?'wrong':'0.162.0-alpha.17.2')});
    }else if(msg.method==='initialized'){
      initializedCount++;
      if(mode==='unsolicited-tool')process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:'tool-request',method:'item/commandExecution/requestApproval',params:{command:'never execute'}})+'\n');
    }else if(msg.method === 'thread/start' && ['joined-normal-owned-client','joined-normal-owned-client-journal'].includes(mode)) {
      const thread = {id: 'joined-new-owned-thread', turns: []};
      process.stdout.write(JSON.stringify({jsonrpc: '2.0', method: 'thread/started', params: {thread}}) + '\n');
      reply(msg.id, {thread});
    }else if(msg.method==='thread/turns/list'){
      if(mode==='paginated') reply(msg.id,{data:[{id:msg.params.cursor?'page-two':'page-one',status:'completed',items:[],itemsView:'full'}],
        nextCursor:msg.params.cursor?null:'next-page',backwardsCursor:null});
      else process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,error:{code:-32601,message:'Legacy fixture has no turn pagination'}})+'\n');
    }else if(msg.method==='thread/read'){
      if (mode.startsWith('joined-reconnect-') || mode.startsWith('joined-adopt-') || mode.startsWith('joined-normal-')) process.stderr.write(`HELD_INIT_COUNTS:${initializeCount}:${initializedCount}\n`);
      if(mode==='read-timeout')continue;
      if(mode==='unknown-id'){reply('not-requested',{thread:{id:threadId,turns:[]}});continue;}
      if(mode==='overflow'){process.stdout.write('x'.repeat(1024*1024+1));continue;}
      const result={thread:{id:mode==='wrong-thread'?'foreign':threadId,turns:[],status:{type:'notLoaded'}},...(mode==='large-read'?{padding:'x'.repeat(600000)}:{})};
      if (mode.startsWith('joined-')) {
        result.thread.id = msg.params.threadId;
        result.thread.turns = msg.params.threadId === threadId
          ? ['joined-native', 'joined-continued'].map(id => ({id, threadId, status: 'completed', items: []})) : [];
        if (mode === 'joined-extra') result.thread.turns.push({id: 'unknown-native', threadId, status: 'completed', items: []});
        if (mode === 'joined-missing') result.thread.turns.pop();
        if (mode === 'joined-duplicate') result.thread.turns[1] = result.thread.turns[0];
        if (mode === 'joined-status') result.thread.turns[1].status = 'failed';
      }
      if(mode==='delayed-read' || mode.startsWith('joined-delay')){process.stderr.write('HELD_READ_PENDING\n');setTimeout(()=>reply(msg.id,result),100);}
      else reply(msg.id,result);if(mode==='duplicate')reply(msg.id,result);
    }else{process.stderr.write('UNEXPECTED OUTGOING METHOD:'+msg.method+'\n');process.exitCode=3;process.stdin.destroy();}
  }
});
process.stdin.on('end',()=>process.exit(0));
