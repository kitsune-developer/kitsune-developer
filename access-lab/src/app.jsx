import {createRoot} from 'react-dom/client';
import {useEffect, useState} from 'react';
import './app.css';

const status={
  unpaid:'Ждём оплату',queued:'В очереди',done:'Доступ открыт',cancelled:'Возврат'
};
const labels={
  paid:'Получено уведомление об оплате. Заказ в очереди.',
  repeat:'Повтор уведомления распознан. Вторая задача не создана.',
  stale:'Старое уведомление отклонено после возврата.',
  grant:'Обработчик выдал доступ.',
  refund:'Возврат принят. Доступ закрыт.',
  'refund-repeat':'Повтор возврата. Заказ уже был отменён.'
};

const errors={
  no_payment:'Возврат возможен только после оплаты.',
  empty_queue:'В очереди больше нет заказов.',
  unknown_order:'Заказ не найден.'
};
function Icon({name, size=18}) {
  const strokes={
    reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
    replay:'M4 9a8.4 8.4 0 1 1 1 8M4 4v6h6 M12 7v5l4 2',
    send:'M4 12h16 M13 5l7 7-7 7',
    refund:'M3 9h11a6 6 0 0 1 0 12h-2M9 3 3 9l6 6',
    check:'m4 12 5 5L20 6',
    alert:'M12 5v8m0 5v1',
    wait:'M12 6v6l4 3M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
    caret:'m9 6 6 6-6 6'
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={strokes[name]}/></svg>;
}
function Journey({order,queue}) {
  const steps=[
    ['Сигналов об оплате',order.notices],
    ['Задач в очереди',queue.includes(order.id)?1:0],
    ['Выдач доступа',order.grants]
  ];
  return <div className="journey">
    {steps.map(([label,value],i)=><div key={label}>
      <div className="measure"><strong>{value}</strong>{i<2&&<span className="connector"><Icon name="send" size={19}/></span>}</div>
      <span>{label}</span>
    </div>)}
  </div>;
}

function About({order}) {
  if(order.state==='unpaid')return <>Заказ создан. Отправьте первое уведомление, чтобы поставить его в очередь.</>;
  if(order.state==='cancelled')return <>Доступ закрыт. Запоздалое уведомление об этой оплате не должно открыть его снова.</>;
  if(order.active)return <>Подписка действует. При повторе сигнала число выдач должно остаться равным одному.</>;
  if(order.notices>1)return <>Заказ один, уведомлений несколько. В очередь попала только одна задача. Доступ пока закрыт.</>;
  return <>Оплата зарегистрирована. До обработки очереди доступ останется закрытым.</>;
}

function App(){
  const [data,setData]=useState(null);
  const [id,setId]=useState('A108');
  const [filter,setFilter]=useState('all');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const rows=data?.orders.filter(o => filter==='all'||filter===o.state) ?? [];
  const order=rows.find(o=>o.id===id) || rows[0];
  async function call(action='orders') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response=await fetch('/api/'+action, {method:action==='orders'?'GET':'POST',headers:{'X-Demo':'access-lab'}});
      const state=await response.json();
      if(!response.ok) throw new Error(errors[state.error]||'Не удалось обновить состояние заказа.');
      setData(state);
      setError('');
      if (action==='reset') {
        setId('A108'); setFilter('all'); setMessage('Исходные заказы восстановлены.');
      } else if (state.result) {
        setId(state.result.order);
        setMessage(state.result.order+' · '+labels[state.result.kind]);
        if(filter!=='all' && state.orders.find(o=>o.id===state.result.order).state!==filter)setFilter('all');
      } else if (error && data) {
        // After a lost response, keep the affected order in view even when its status changed.
        if (order) {
          setId(order.id);
          if (filter!=='all' && state.orders.find(o=>o.id===order.id)?.state!==filter) setFilter('all');
        }
        setMessage('Состояние заказов обновлено.');
      }
    } catch (e) {
      setError(e instanceof TypeError ? 'Не удалось получить ответ сервера.' : e.message);
    } finally { setBusy(false); }
  }
  useEffect(()=>{ call(); },[]);
  if(error)return <main className="loader">
    <div className="recovery">
      <h1>{data?'Проверьте состояние заказов':'Не удалось загрузить заказы'}</h1>
      <p role="alert">{error}</p>
      {data&&<p>Сервер мог выполнить операцию. Обновите данные, чтобы увидеть результат.</p>}
      <button className="secondary" disabled={busy} onClick={()=>call('orders')}>
        <Icon name="reset"/>{busy?'Обновляю…':data?'Обновить':'Повторить'}
      </button>
    </div>
  </main>;
  if(!data)return <main className="loader"><p>Загружаю учебные заказы…</p></main>;
  const events=data.events.filter(e=>e.order===order?.id).reverse();
  const next=data.queue[0];
  const repeat=order?.state!=='unpaid';

  return <main>
    <header>
      <div className="brand"><svg viewBox="0 0 32 32" width="31" height="31" aria-hidden="true">
        <path d="M2 4h5c11 0 10 12 20 12h3M2 16h28M2 28h5c11 0 10-12 20-12h3" stroke="currentColor" strokeWidth="3.6" fill="none"/>
      </svg>Сверка подписок</div>
      <div className="tools"><span>Учебный стенд</span><button className="reset" disabled={busy} onClick={()=>call('reset')}><Icon name="reset"/>Начать заново</button></div>
    </header>
    <div className="lead">
      <h1>Одна оплата, один доступ</h1>
      <p>Повторите уведомление, затем обработайте очередь. Сколько раз откроется доступ?</p>
    </div>
    <div className="workspace">
      <aside aria-label="Выбор заказа">
        <div className="listTitle">
          <h2>Заказы</h2>
          <select aria-label="Статус заказа" value={filter} disabled={busy} onChange={e=>{setFilter(e.target.value);setMessage('')}}>
            <option value="all">Все статусы</option>
            {Object.entries(status).map(([key,value])=><option key={key} value={key}>{value}</option>)}
          </select>
        </div>
        <div className="list">
          {rows.map(o=><button key={o.id} className="record" disabled={busy}
            onClick={()=>{setId(o.id); setMessage('');setError('')}} aria-pressed={o.id===order?.id}>
            <span><b>{o.id}</b><small>{o.plan}</small></span>
            <span className={'tag '+o.state}>{status[o.state]}</span>
            <Icon name="caret" size={15}/>
          </button>)}
          {!rows.length&&<button className="empty" onClick={()=>setFilter('all')}>Снять фильтр</button>}
        </div>
        <div className="queue">
          <div><b>Очередь</b><span>{data.queue.length}</span></div>
          <p>{next ? data.queue.join(' → ') : 'Все задачи обработаны'}</p>
          <button className="primary" disabled={busy||!next} onClick={()=>call('next')}>
            {next?'Обработать '+next:'Очередь пуста'} <Icon name={next?'send':'check'}/>
          </button>
        </div>
      </aside>
      <section className="detail" aria-label="Проверка выдачи" aria-busy={busy}>
        {order ? <>
          <div className="heading">
            <h2>Заказ {order.id}</h2>
            <span className={'tag '+order.state}><span className="dot"/>{status[order.state]}</span>
          </div>
          <Journey order={order} queue={data.queue}/>
          <p className="context"><About order={order}/></p>
          <div className="actions">
            <button className="secondary" disabled={busy} onClick={()=>call('orders/'+order.id+'/pay')}>
              <Icon name={repeat?'replay':'send'}/>{repeat?'Повторить уведомление':'Сообщить об оплате'}
            </button>
            <button className="refund" disabled={busy||!repeat||order.state==='cancelled'} onClick={()=>call('orders/'+order.id+'/refund')}>
              <Icon name="refund" size={16}/>Оформить возврат
            </button>
          </div>
          <div className="journal">
            <h3>История заказа</h3>
            <ol key={order.id+'-'+events.length}>
              {events.map((event,i)=><li key={event.id} className={event.kind}>
                <span className="count">{String(events.length-i).padStart(2,'0')}</span>
                <span>{labels[event.kind]}</span>
              </li>)}
            </ol>
            {!events.length&&<p>Уведомлений ещё не было.</p>}
          </div>
        </> : <div className="noResults"><h2>Подходящих заказов нет</h2><p>Выберите другой статус или снимите фильтр.</p></div>}
      </section>
    </div>
    <div className="foot">
      <small>Данные вымышлены. Списаний нет.</small>
      <span role="status" aria-live="polite">{message}</span>
    </div>
  </main>;
}
createRoot(document.getElementById('root')).render(<App/>);
