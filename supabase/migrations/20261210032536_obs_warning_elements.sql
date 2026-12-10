-- OBS scene designer: live NWS warning elements (NWTT element pages, obswarn.js).
--   * 'warnbar'   = warning bar: every active warning that matches in turn (countdown, type, counties, crawl of its details).
--   * 'warnalert' = new-warning banner: slides in when the NWS issues a new warning that matches.
--   Both: scope = which warnings ('severe', 'tornado', 'flood', 'winter', 'fire', 'warnings'), states = '' (whole US) or
--   up to 60 two-letter codes ("IL,OH"). warnbar: speed 20-600 frame px/s, idle 'message' | 'hide'. warnalert: hold 5-120 s.
--   The pages read api.weather.gov in the OBS computer's browser; nothing about the warnings is stored here.
-- Same function as 20261208152556_obs_scene_ticker otherwise.

create or replace function public.bc_obs_clean_layout(p jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare o2 jsonb; sc jsonb; so jsonb; scenes jsonb := '[]'::jsonb; srcs jsonb; k text; o jsonb; names text[] := '{}'; nm text; u text; b text;
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Scene layout is not valid.'; end if;
  if pg_column_size(p) > 65536 then raise exception 'Scene layout is too large.'; end if;
  if jsonb_typeof(p->'scenes') <> 'array' or jsonb_array_length(p->'scenes') = 0 then raise exception 'A scene layout needs at least one scene.'; end if;
  if jsonb_array_length(p->'scenes') > 20 then raise exception 'At most 20 scenes per layout.'; end if;
  for sc in select x from jsonb_array_elements(p->'scenes') x loop
    nm := btrim(coalesce(sc->>'name', ''));
    if jsonb_typeof(sc) <> 'object' or nm = '' or char_length(nm) > 80 then raise exception 'Every scene needs a name (up to 80 characters).'; end if;
    if nm = any(names) then raise exception 'Two scenes are called "%".', nm; end if;
    names := names || nm;
    if jsonb_typeof(coalesce(sc->'sources', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(sc->'sources', '[]'::jsonb)) > 24 then raise exception 'Scene "%": at most 24 sources.', nm; end if;
    srcs := '[]'::jsonb;
    for so in select x from jsonb_array_elements(coalesce(sc->'sources', '[]'::jsonb)) x loop
      k := so->>'kind';
      if jsonb_typeof(so) <> 'object' or k is null or k not in ('map', 'graphics', 'camera', 'media', 'browser', 'color', 'text', 'lower', 'clock', 'image', 'ticker', 'warnbar', 'warnalert') then raise exception 'Scene "%": unknown source type.', nm; end if;
      foreach u in array array['x', 'y', 'w', 'h'] loop
        if jsonb_typeof(so->u) <> 'number' then raise exception 'Scene "%": source position must be numbers.', nm; end if;
      end loop;
      if (so->>'w')::numeric not between 8 and 3840 or (so->>'h')::numeric not between 8 and 2160
         or (so->>'x')::numeric not between -1920 and 3840 or (so->>'y')::numeric not between -1080 and 2160 then
        raise exception 'Scene "%": a source is outside the frame.', nm;
      end if;
      o := jsonb_build_object('kind', k, 'label', left(btrim(coalesce(so->>'label', '')), 60),
        'x', round((so->>'x')::numeric), 'y', round((so->>'y')::numeric), 'w', round((so->>'w')::numeric), 'h', round((so->>'h')::numeric),
        'hidden', coalesce(so->'hidden' = 'true'::jsonb, false));
      if so->'locked' = 'true'::jsonb then o := o || jsonb_build_object('locked', true); end if;
      if k = 'camera' then
        if (so->>'cam') !~ '^[1-8]$' then raise exception 'Scene "%": camera slots are numbered 1 to 8.', nm; end if;
        o := o || jsonb_build_object('cam', (so->>'cam')::int);
      elsif k = 'media' then
        u := btrim(coalesce(so->>'url', ''));
        if u !~* '^(srt|rtmps?|rtsp|https?)://[^\s"<>]+$' or char_length(u) > 500 then raise exception 'Scene "%": a feed needs an srt://, rtmp://, rtsp:// or https:// address.', nm; end if;
        o := o || jsonb_build_object('url', u);
      elsif k in ('browser', 'image') then
        u := btrim(coalesce(so->>'url', ''));
        if u !~* '^https://[^\s"<>]+$' or char_length(u) > 500 then raise exception 'Scene "%": % needs an https:// address.', nm, case k when 'image' then 'an image' else 'a web page source' end; end if;
        o := o || jsonb_build_object('url', u);
        if k = 'image' then o := o || jsonb_build_object('fit', case when so->>'fit' = 'cover' then 'cover' else 'contain' end); end if;
      elsif k = 'color' then
        if coalesce(so->>'color', '') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Scene "%": colour must be #RRGGBB.', nm; end if;
        o := o || jsonb_build_object('color', upper(so->>'color'));
      elsif k = 'lower' then
        if btrim(coalesce(so->>'title', '')) = '' or char_length(so->>'title') > 80 or char_length(coalesce(so->>'sub', '')) > 120 then raise exception 'Scene "%": a lower third needs a name (up to 80 characters) and a line under it of up to 120.', nm; end if;
        if coalesce(so->>'accent', '#F2453D') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Scene "%": colour must be #RRGGBB.', nm; end if;
        o := o || jsonb_build_object('title', btrim(so->>'title'), 'sub', btrim(coalesce(so->>'sub', '')), 'accent', upper(coalesce(so->>'accent', '#F2453D')));
      elsif k in ('warnbar', 'warnalert') then
        if coalesce(so->>'scope', 'severe') not in ('severe', 'tornado', 'flood', 'winter', 'fire', 'warnings') then raise exception 'Scene "%": unknown kind of warnings.', nm; end if;
        if coalesce(so->>'states', '') !~ '^([A-Z]{2}(,[A-Z]{2}){0,59})?$' then raise exception 'Scene "%": states must be 2-letter codes separated by commas (e.g. IL,OH).', nm; end if;
        o := o || jsonb_build_object('scope', coalesce(so->>'scope', 'severe'), 'states', coalesce(so->>'states', ''));
        if k = 'warnbar' then
          if jsonb_typeof(coalesce(so->'speed', '160'::jsonb)) <> 'number' or coalesce((so->>'speed')::numeric, 160) not between 20 and 600 then raise exception 'Scene "%": warning bar speed must be 20 to 600.', nm; end if;
          o := o || jsonb_build_object('speed', round(coalesce((so->>'speed')::numeric, 160)), 'idle', case when so->>'idle' = 'hide' then 'hide' else 'message' end);
        else
          if jsonb_typeof(coalesce(so->'hold', '20'::jsonb)) <> 'number' or coalesce((so->>'hold')::numeric, 20) not between 5 and 120 then raise exception 'Scene "%": the banner shows for 5 to 120 seconds.', nm; end if;
          o := o || jsonb_build_object('hold', round(coalesce((so->>'hold')::numeric, 20)));
        end if;
      end if;
      if k in ('text', 'clock', 'ticker') then
        if k = 'text' then
          if btrim(coalesce(so->>'text', '')) = '' or char_length(so->>'text') > 500 then raise exception 'Scene "%": a text box needs text (up to 500 characters).', nm; end if;
          o := o || jsonb_build_object('text', so->>'text');
        elsif k = 'ticker' then
          if jsonb_typeof(so->'items') <> 'array' then raise exception 'Scene "%": a ticker needs headlines.', nm; end if;
          select coalesce(jsonb_agg(btrim(x)), '[]'::jsonb) into o2 from jsonb_array_elements_text(so->'items') x where btrim(x) <> '';
          if jsonb_array_length(o2) = 0 or jsonb_array_length(o2) > 30 then raise exception 'Scene "%": a ticker needs 1 to 30 headlines.', nm; end if;
          if exists (select 1 from jsonb_array_elements_text(o2) x where char_length(x) > 200) then raise exception 'Scene "%": ticker headlines can be up to 200 characters.', nm; end if;
          if char_length(coalesce(so->>'tag', '')) > 24 then raise exception 'Scene "%": the ticker tag can be up to 24 characters.', nm; end if;
          if coalesce(so->>'tagColor', '#F2453D') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Scene "%": colour must be #RRGGBB.', nm; end if;
          if jsonb_typeof(coalesce(so->'speed', '140'::jsonb)) <> 'number' or coalesce((so->>'speed')::numeric, 140) not between 20 and 600
             or jsonb_typeof(coalesce(so->'hold', '6'::jsonb)) <> 'number' or coalesce((so->>'hold')::numeric, 6) not between 2 and 30 then
            raise exception 'Scene "%": ticker speed must be 20 to 600 and time per headline 2 to 30 seconds.', nm;
          end if;
          o := o || jsonb_build_object('items', o2, 'mode', case when so->>'mode' = 'flip' then 'flip' else 'crawl' end,
            'speed', round(coalesce((so->>'speed')::numeric, 140)), 'hold', round(coalesce((so->>'hold')::numeric, 6)),
            'tag', btrim(coalesce(so->>'tag', '')), 'tagColor', upper(coalesce(so->>'tagColor', '#F2453D')));
        else
          if coalesce(so->>'tz', '') !~ '^([A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2})?$' or char_length(coalesce(so->>'tz', '')) > 64 then raise exception 'Scene "%": unknown time zone.', nm; end if;
          o := o || jsonb_build_object('tz', coalesce(so->>'tz', ''), 'h24', coalesce(so->'h24' = 'true'::jsonb, false), 'secs', coalesce(so->'secs' = 'true'::jsonb, false), 'zone', coalesce(so->'zone' = 'true'::jsonb, false));
        end if;
        if coalesce(so->>'font', 'Oswald') not in ('Oswald', 'Barlow Condensed', 'Barlow', 'Merriweather', 'Roboto Mono') then raise exception 'Scene "%": unknown font.', nm; end if;
        if jsonb_typeof(coalesce(so->'size', '48'::jsonb)) <> 'number' or coalesce((so->>'size')::numeric, 48) not between 8 and 400 then raise exception 'Scene "%": text size must be 8 to 400.', nm; end if;
        if coalesce(so->>'color', '#FFFFFF') !~ '^#[0-9A-Fa-f]{6}$' or coalesce(so->>'bg', '') !~ '^(#[0-9A-Fa-f]{6})?$' then raise exception 'Scene "%": colour must be #RRGGBB.', nm; end if;
        if jsonb_typeof(coalesce(so->'bgAlpha', '1'::jsonb)) <> 'number' or coalesce((so->>'bgAlpha')::numeric, 1) not between 0 and 1
           or jsonb_typeof(coalesce(so->'pad', '0'::jsonb)) <> 'number' or coalesce((so->>'pad')::numeric, 0) not between 0 and 200 then raise exception 'Scene "%": text box settings out of range.', nm; end if;
        o := o || jsonb_build_object('font', coalesce(so->>'font', 'Oswald'), 'size', round(coalesce((so->>'size')::numeric, 48)), 'color', upper(coalesce(so->>'color', '#FFFFFF')),
          'bold', coalesce(so->'bold' = 'true'::jsonb, false), 'italic', coalesce(so->'italic' = 'true'::jsonb, false), 'upper', coalesce(so->'upper' = 'true'::jsonb, false),
          'shadow', coalesce(so->'shadow' = 'true'::jsonb, false),
          'align', case when so->>'align' in ('left', 'center', 'right') then so->>'align' else 'left' end,
          'valign', case when so->>'valign' in ('top', 'middle', 'bottom') then so->>'valign' else 'middle' end,
          'bg', upper(coalesce(so->>'bg', '')), 'bgAlpha', round(coalesce((so->>'bgAlpha')::numeric, 1), 2), 'pad', round(coalesce((so->>'pad')::numeric, 0)));
      end if;
      srcs := srcs || jsonb_build_array(o);
    end loop;
    scenes := scenes || jsonb_build_array(jsonb_build_object('name', nm, 'sources', srcs));
  end loop;
  return jsonb_build_object('name', left(btrim(coalesce(p->>'name', '')), 80), 'scenes', scenes);
end $$;
revoke all on function public.bc_obs_clean_layout(jsonb) from public, anon;
grant execute on function public.bc_obs_clean_layout(jsonb) to authenticated;
notify pgrst, 'reload schema';
