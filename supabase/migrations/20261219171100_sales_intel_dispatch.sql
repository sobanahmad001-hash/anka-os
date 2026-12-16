-- Each tick issues up to six single-use tickets. Only the funded snapshot
-- can reserve credits. New contacts receive a no-cost website review.
create function sales_private.dispatch_intel() returns void language plpgsql security definer set search_path='' as $$
declare k uuid; tickets uuid[];
begin
 if not exists(select from sales_private.intel_batch where enabled) then return;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('sales-intel-dispatch',0)) then return;end if;
 if (select count(*) from sales_private.intel where started>now()-interval '55 seconds')>=6 then return;end if;
 tickets=sales_private.intel_queue();
 foreach k in array tickets loop
  perform net.http_post(url:='https://fhoxaogfjszftoqtnbav.supabase.co/functions/v1/sales-intelligence',
    body:=jsonb_build_object('ticket',k),timeout_milliseconds:=130000);
 end loop;
end $$;
revoke all on function sales_private.dispatch_intel() from public,anon,authenticated,anka_sales_only;
select cron.schedule('sales-research-dispatch','* * * * *','select sales_private.dispatch_intel()');
