CREATE OR REPLACE FUNCTION public.admin_update_customer_booking(p_booking_id uuid, p_new_status text, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare current_booking public.customer_bookings; updated_booking public.customer_bookings; history_id uuid; clean_reason text:=left(trim(coalesce(p_reason,'')),2000); begin
if auth.role()<>'authenticated' or not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
if p_new_status not in ('under_review','accepted','refused','in_progress','completed','cancelled') then raise exception 'Invalid booking action.' using errcode='22023'; end if;
if p_new_status='refused' and length(clean_reason)<3 then raise exception 'A refusal reason is required.' using errcode='22023'; end if;
if p_new_status='cancelled' and length(regexp_replace(clean_reason,'^[[:space:]]+|[[:space:]]+$','','g'))<3 then raise exception 'Un motif d’annulation est obligatoire.' using errcode='22023'; end if;
select * into current_booking from public.customer_bookings where id=p_booking_id for update; if not found then raise exception 'Booking not found.' using errcode='P0002'; end if;
if current_booking.status=p_new_status then return jsonb_build_object('changed',false,'status',current_booking.status,'reservation_number',current_booking.reservation_number); end if;
if (p_new_status='under_review' and current_booking.status not in ('pending_validation','under_review','accepted')) or (p_new_status='accepted' and current_booking.status not in ('pending_validation','under_review')) or (p_new_status='refused' and current_booking.status not in ('pending_validation','under_review')) or (p_new_status='in_progress' and current_booking.status not in ('accepted','in_progress')) or (p_new_status='completed' and current_booking.status not in ('in_progress','accepted','completed')) or (p_new_status='cancelled' and current_booking.status not in ('pending_validation','under_review','accepted')) then raise exception 'Invalid booking status transition.' using errcode='22023'; end if;
update public.customer_bookings set status=p_new_status,decline_reason=case when p_new_status='refused' then clean_reason else '' end,updated_at=now() where id=p_booking_id returning * into updated_booking;
insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason) values(p_booking_id,auth.uid(),p_new_status,clean_reason) returning id into history_id;
insert into public.customer_booking_email_outbox(booking_id,event_id,event_type) values(p_booking_id,history_id,'status_changed');
return jsonb_build_object('changed',true,'status',updated_booking.status,'reservation_number',updated_booking.reservation_number,'outbox_id',(select id from public.customer_booking_email_outbox where event_id=history_id)); end; $function$;
