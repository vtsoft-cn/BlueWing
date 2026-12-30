package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.str;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import mobile.Mobile;
import org.json.JSONObject;

/** The exact IPv4 routes and DNS suffixes used by VpnService. No DNS lookups. */
final class CompanyResources {
    private final List<Range> ranges=new ArrayList<>();
    private final List<String> names=new ArrayList<>();
    private final List<String> entries=new ArrayList<>();
    private static final class Range {
        final String cidr;
        final int mask,network;
        Range(String cidr){
            this.cidr=cidr;
            String[] parts=cidr.split("/");
            mask=-1<<(32-Integer.parseInt(parts[1]));
            network=ipv4(parts[0])&mask;
        }
    }
    // Only canonical addresses validated by the VPN core or Enterprise.gateway reach here.
    private static int ipv4(String address){
        int result=0;
        for(String part:address.split("\\."))result=(result<<8)|Integer.parseInt(part);
        return result;
    }
    CompanyResources(String routes,String suffixes){
        for(String cidr:routes.split("\n"))if(!cidr.isEmpty()){
            ranges.add(new Range(cidr));
            entries.add(cidr);
        }
        for(String name:suffixes.split("\n"))if(!name.isEmpty()){
            names.add(name);
            entries.add("*."+name);
        }
    }
    static CompanyResources saved(JSONObject profile)throws Exception{
        String routes=str(profile,"routes"),names=str(profile,"suffixes");
        // Reuse the native parser for 192.168.*, single hosts, and *.company.example.
        return new CompanyResources(routes.isEmpty()?"":Mobile.normalizeRoutes(routes),
            names.isEmpty()?"":Mobile.normalizeSuffixes(names));
    }
    int routeCount(){return ranges.size();}
    int suffixCount(){return names.size();}

    static final class Result {
        String host="",match="",suggestion="";
        boolean ip,ipv6;
        List<String> items=new ArrayList<>();
    }
    Result find(String input){
        String query=input.trim().toLowerCase(Locale.ROOT);
        Result result=new Result();
        if(query.isEmpty()){result.items=entries;return result;}
        // Users also search by part of a rule. A wildcard or a CIDR is not
        // a single host and must never turn into a proposed host addition.
        if(!query.contains("*")&&!query.matches("[0-9.]+/[0-9]+/?")){
            try{
                if(query.startsWith("http://"))query="https://"+query.substring(7);
                if(!query.contains("://"))query=query.split("[/?#]",2)[0];
                result.host=Enterprise.gateway(query).getString("host");
            }catch(IOException|org.json.JSONException ignored){ /* Filter literal text below. */ }
        }
        String host=result.host;
        if(!host.isEmpty()){
            result.ip=host.matches("[0-9.]+");
            result.ipv6=host.indexOf(':')>=0;
            if(result.ip){
                int ip=ipv4(host),best=0;
                for(Range r:ranges)if((ip&r.mask)==r.network){
                    result.items.add(r.cidr);
                    if(Integer.bitCount(r.mask)>best){result.match=r.cidr;best=Integer.bitCount(r.mask);}
                }
                // This editor only accepts private RFC 1918 addresses. It will
                // still revalidate a suggestion before persisting anything.
                int top=ip>>>24;
                if(result.match.isEmpty()&&(top==10 || (ip>>>20)==0xac1 || (ip>>>16)==0xc0a8))
                    result.suggestion=host;
                return result;
            }
            if(result.ipv6)return result;
            for(String suffix:names)if(host.equals(suffix)||host.endsWith("."+suffix)){
                result.items.add("*."+suffix);
                if(suffix.length()>result.match.length())result.match=suffix;
            }
            if(!result.match.isEmpty()){
                result.match="*."+result.match;
                return result;
            }
            if(host.indexOf('.')>0)result.suggestion=host;
            query=host;
        }
        for(String item:entries)if(item.contains(query))result.items.add(item);
        return result;
    }
}
