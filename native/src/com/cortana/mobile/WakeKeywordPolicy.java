package com.cortana.mobile;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Exact result labels and assets for the pinned model. No text substring matching. */
public final class WakeKeywordPolicy {
    private WakeKeywordPolicy() {}
    private static final String PRIMARY="▁C OR T AN A @CORTANA";
    private static final String LEGACY="▁HE Y ▁C OR T AN A @HEY_CORTANA";
    public static boolean accepts(String label) {
        if(label==null)return false;
        String v=label.trim().toUpperCase(Locale.ROOT);
        return v.equals("CORTANA")||v.equals("HEY_CORTANA")||v.equals("HEY CORTANA");
    }
    public static void validateAssets(InputStream tokens,InputStream keywords) throws IOException {
        Set<String> known=new HashSet<>(), seen=new HashSet<>();
        try(BufferedReader r=new BufferedReader(new InputStreamReader(tokens,StandardCharsets.UTF_8))) {
            String line;
            while((line=r.readLine())!=null){
                String[] pair=line.trim().split("\\s+");
                if(pair.length==2)known.add(pair[0]);
            }
        }
        try(BufferedReader r=new BufferedReader(new InputStreamReader(keywords,StandardCharsets.UTF_8))) {
            String line;
            while((line=r.readLine())!=null){
                String clean=line.trim().replaceAll("\\s+"," ");
                if(!clean.equals(PRIMARY)&&!clean.equals(LEGACY))throw new IOException("Invalid wake keyword sequence");
                if(!seen.add(clean))throw new IOException("Duplicate wake keyword");
                String[] pieces=clean.split(" ");
                for(int i=0;i<pieces.length-1;i++)if(!known.contains(pieces[i])||pieces[i].equals("<unk>"))throw new IOException("Invalid wake keyword token");
            }
        }
        if(seen.size()!=2)throw new IOException("Missing wake keyword");
    }
}
