package com.mylittlewallet.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Locale;

/**
 * Dictée et lecture à voix haute. La WebView Android n'a pas la Web Speech API de Chrome : le système les fournit.
 * La dictée passe par la fenêtre du système : l'application n'a pas besoin de la permission micro.
 */
@CapacitorPlugin(name = "Voice")
public class VoicePlugin extends Plugin {

    private TextToSpeech tts;
    private boolean ready = false;
    private PluginCall speaking;
    /** Numéro de la lecture en cours : les évènements d'une lecture remplacée sont ignorés. */
    private int session = 0;
    private int position = 0;

    @PluginMethod
    public void listen(PluginCall call) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR");
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            startActivityForResult(call, intent, "onHeard");
        } catch (ActivityNotFoundException e) {
            call.reject("Dictée absente", "unavailable");
        }
    }

    @ActivityCallback
    private void onHeard(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject data = new JSObject();
        String text = "";
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            ArrayList<String> heard = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (heard != null && !heard.isEmpty()) text = heard.get(0);
        }
        data.put("text", text);
        call.resolve(data);
    }

    @PluginMethod
    public synchronized void speak(PluginCall call) {
        String text = call.getString("text", "");
        endSpeech(false);
        speaking = call;
        position = 0;
        session++;
        if (ready) {
            start(text, session);
            return;
        }
        if (tts != null) tts.shutdown();
        final int wanted = session;
        tts = new TextToSpeech(getContext(), (status) -> onReady(status, text, wanted));
    }

    private synchronized void onReady(int status, String text, int wanted) {
        ready = status == TextToSpeech.SUCCESS;
        if (wanted != session) return;
        if (!ready) {
            endSpeech(true);
            return;
        }
        tts.setLanguage(Locale.FRANCE);
        tts.setOnUtteranceProgressListener(
            new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {}

                @Override
                public void onRangeStart(String id, int start, int end, int frame) {
                    track(id, start);
                }

                @Override
                public void onDone(String id) {
                    finish(id);
                }

                @Override
                public void onError(String id) {
                    finish(id);
                }
            }
        );
        start(text, wanted);
    }

    // Un texte long est lu par morceaux : le moteur refuse au-delà d'environ 4 000 caractères.
    // Identifiant d'un morceau : « lecture:début:dernier ».
    private void start(String text, int current) {
        if (text.trim().isEmpty()) {
            endSpeech(true);
            return;
        }
        int limit = Math.min(3000, TextToSpeech.getMaxSpeechInputLength());
        int from = 0;
        while (from < text.length()) {
            int to = Math.min(text.length(), from + limit);
            if (to < text.length()) {
                int space = text.lastIndexOf(' ', to);
                if (space > from) to = space;
            }
            String id = current + ":" + from + ":" + (to == text.length() ? 1 : 0);
            int queue = from == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
            if (tts.speak(text.substring(from, to), queue, new Bundle(), id) != TextToSpeech.SUCCESS) {
                endSpeech(true);
                return;
            }
            from = to;
        }
    }

    private synchronized void track(String id, int start) {
        String[] parts = id.split(":");
        if (Integer.parseInt(parts[0]) == session) position = Integer.parseInt(parts[1]) + start;
    }

    private synchronized void finish(String id) {
        String[] parts = id.split(":");
        if (Integer.parseInt(parts[0]) == session && parts[2].equals("1")) endSpeech(true);
    }

    /** Arrête la lecture. L'appel « speak » en cours reçoit la position atteinte, pour reprendre plus tard. */
    @PluginMethod
    public synchronized void stop(PluginCall call) {
        endSpeech(false);
        session++;
        if (tts != null && ready) tts.stop();
        call.resolve();
    }

    private synchronized void endSpeech(boolean finished) {
        if (speaking == null) return;
        JSObject data = new JSObject();
        data.put("finished", finished);
        data.put("offset", position);
        speaking.resolve(data);
        speaking = null;
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        tts = null;
        ready = false;
    }
}
