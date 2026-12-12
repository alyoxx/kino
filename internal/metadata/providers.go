package metadata

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type ProviderConfig struct {
	TMDBKey         string   `json:"tmdb_key,omitempty"`
	EnabledSources  []string `json:"enabled_sources"`
	PreferredLang   string   `json:"preferred_lang"`
}

type SearchResult struct {
	Provider    string  `json:"provider"`
	ExternalID  string  `json:"external_id"`
	Title       string  `json:"title"`
	Year        int     `json:"year,omitempty"`
	MediaType   string  `json:"media_type"`
	Overview    string  `json:"overview"`
	PosterURL   string  `json:"poster_url"`
	BackdropURL string  `json:"backdrop_url"`
	Genres      string  `json:"genres"`
	Rating      float64 `json:"rating,omitempty"`
}

var DefaultSources = []string{"tmdb", "cinemeta", "tvmaze", "itunes", "jikan", "wikipedia"}

type Client struct {
	http *http.Client
}

func NewClient() *Client {
	return &Client{
		http: &http.Client{Timeout: 10 * time.Second},
	}
}

func (c *Client) VerifyTMDB(ctx context.Context, apiKey string) error {
	key := strings.TrimSpace(apiKey)
	if key == "" {
		return errors.New("TMDB API key is empty")
	}
	u := "https://api.themoviedb.org/3/configuration"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	if strings.HasPrefix(key, "eyJ") {
		req.Header.Set("Authorization", "Bearer "+key)
	} else {
		q := req.URL.Query()
		q.Set("api_key", key)
		req.URL.RawQuery = q.Encode()
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("TMDB verification failed (HTTP %d)", resp.StatusCode)
	}
	return nil
}

func (c *Client) SearchAll(ctx context.Context, query, mediaType string, cfg ProviderConfig) []SearchResult {
	sources := cfg.EnabledSources
	if len(sources) == 0 {
		sources = DefaultSources
	}
	var results []SearchResult
	for _, src := range sources {
		switch src {
		case "tmdb":
			if cfg.TMDBKey != "" {
				results = append(results, c.searchTMDB(ctx, query, mediaType, cfg.TMDBKey, cfg.PreferredLang)...)
			}
		case "cinemeta":
			results = append(results, c.searchCinemeta(ctx, query, mediaType)...)
		case "tvmaze":
			if mediaType == "" || mediaType == "episode" || mediaType == "series" || mediaType == "show" {
				results = append(results, c.searchTVmaze(ctx, query)...)
			}
		case "itunes":
			results = append(results, c.searchITunes(ctx, query, mediaType)...)
		case "jikan":
			results = append(results, c.searchJikan(ctx, query)...)
		case "wikipedia":
			results = append(results, c.searchWikipedia(ctx, query)...)
		}
	}
	return results
}

func (c *Client) searchTMDB(ctx context.Context, query, mediaType, key, lang string) []SearchResult {
	if lang == "" {
		lang = "en-US"
	}
	endpoint := "https://api.themoviedb.org/3/search/multi"
	if mediaType == "movie" {
		endpoint = "https://api.themoviedb.org/3/search/movie"
	} else if mediaType == "episode" || mediaType == "series" {
		endpoint = "https://api.themoviedb.org/3/search/tv"
	}

	u, _ := url.Parse(endpoint)
	q := u.Query()
	q.Set("query", query)
	q.Set("language", lang)
	if !strings.HasPrefix(key, "eyJ") {
		q.Set("api_key", key)
	}
	u.RawQuery = q.Encode()

	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if strings.HasPrefix(key, "eyJ") {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	defer resp.Body.Close()

	var payload struct {
		Results []struct {
			ID           int     `json:"id"`
			Title        string  `json:"title"`
			Name         string  `json:"name"`
			Overview     string  `json:"overview"`
			PosterPath   string  `json:"poster_path"`
			BackdropPath string  `json:"backdrop_path"`
			ReleaseDate  string  `json:"release_date"`
			FirstAirDate string  `json:"first_air_date"`
			MediaType    string  `json:"media_type"`
			VoteAverage  float64 `json:"vote_average"`
		} `json:"results"`
	}
	if json.NewDecoder(resp.Body).Decode(&payload) != nil {
		return nil
	}

	var out []SearchResult
	for i, r := range payload.Results {
		if i >= 5 {
			break
		}
		title := r.Title
		if title == "" {
			title = r.Name
		}
		dateStr := r.ReleaseDate
		if dateStr == "" {
			dateStr = r.FirstAirDate
		}
		year := 0
		if len(dateStr) >= 4 {
			year, _ = strconv.Atoi(dateStr[:4])
		}
		poster := ""
		if r.PosterPath != "" {
			poster = "https://image.tmdb.org/t/p/w780" + r.PosterPath
		}
		backdrop := ""
		if r.BackdropPath != "" {
			backdrop = "https://image.tmdb.org/t/p/original" + r.BackdropPath
		}
		mt := "movie"
		if r.MediaType == "tv" || mediaType == "episode" {
			mt = "episode"
		}
		out = append(out, SearchResult{
			Provider:    "TMDB",
			ExternalID:  strconv.Itoa(r.ID),
			Title:       title,
			Year:        year,
			MediaType:   mt,
			Overview:    r.Overview,
			PosterURL:   poster,
			BackdropURL: backdrop,
			Genres:      "TMDB Verified",
			Rating:      r.VoteAverage,
		})
	}
	return out
}

func (c *Client) searchCinemeta(ctx context.Context, query, mediaType string) []SearchResult {
	kind := "movie"
	if mediaType == "episode" || mediaType == "series" {
		kind = "series"
	}
	u := fmt.Sprintf("https://v3-cinemeta.strem.io/catalog/%s/top/search=%s.json", kind, url.PathEscape(query))
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	defer resp.Body.Close()

	var payload struct {
		Metas []struct {
			ID          string   `json:"id"`
			Name        string   `json:"name"`
			Poster      string   `json:"poster"`
			Background  string   `json:"background"`
			Description string   `json:"description"`
			ReleaseInfo string   `json:"releaseInfo"`
			Genres      []string `json:"genres"`
			IMDBRating  string   `json:"imdbRating"`
		} `json:"metas"`
	}
	if json.NewDecoder(resp.Body).Decode(&payload) != nil {
		return nil
	}
	var out []SearchResult
	for i, m := range payload.Metas {
		if i >= 5 {
			break
		}
		year, _ := strconv.Atoi(strings.Split(m.ReleaseInfo, "–")[0])
		rating, _ := strconv.ParseFloat(m.IMDBRating, 64)
		out = append(out, SearchResult{
			Provider:    "Cinemeta",
			ExternalID:  m.ID,
			Title:       m.Name,
			Year:        year,
			MediaType:   kind,
			Overview:    m.Description,
			PosterURL:   m.Poster,
			BackdropURL: m.Background,
			Genres:      strings.Join(m.Genres, " · "),
			Rating:      rating,
		})
	}
	return out
}

func (c *Client) searchTVmaze(ctx context.Context, query string) []SearchResult {
	u := "https://api.tvmaze.com/search/shows?q=" + url.QueryEscape(query)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	defer resp.Body.Close()

	var payload []struct {
		Show struct {
			ID        int      `json:"id"`
			Name      string   `json:"name"`
			Premiered string   `json:"premiered"`
			Genres    []string `json:"genres"`
			Summary   string   `json:"summary"`
			Rating    struct {
				Average float64 `json:"average"`
			} `json:"rating"`
			Image struct {
				Medium   string `json:"medium"`
				Original string `json:"original"`
			} `json:"image"`
		} `json:"show"`
	}
	if json.NewDecoder(resp.Body).Decode(&payload) != nil {
		return nil
	}
	var out []SearchResult
	for i, entry := range payload {
		if i >= 5 {
			break
		}
		s := entry.Show
		year := 0
		if len(s.Premiered) >= 4 {
			year, _ = strconv.Atoi(s.Premiered[:4])
		}
		summary := stripHTML(s.Summary)
		out = append(out, SearchResult{
			Provider:    "TVmaze",
			ExternalID:  strconv.Itoa(s.ID),
			Title:       s.Name,
			Year:        year,
			MediaType:   "episode",
			Overview:    summary,
			PosterURL:   s.Image.Original,
			BackdropURL: s.Image.Original,
			Genres:      strings.Join(s.Genres, " · "),
			Rating:      s.Rating.Average,
		})
	}
	return out
}

func (c *Client) searchITunes(ctx context.Context, query, mediaType string) []SearchResult {
	entity := "movie"
	media := "movie"
	if mediaType == "episode" || mediaType == "series" {
		entity = "tvSeason"
		media = "tvShow"
	}
	u := fmt.Sprintf("https://itunes.apple.com/search?term=%s&media=%s&entity=%s&limit=5",
		url.QueryEscape(query), media, entity)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	defer resp.Body.Close()

	var payload struct {
		Results []struct {
			TrackID          int    `json:"trackId"`
			CollectionID     int    `json:"collectionId"`
			TrackName        string `json:"trackName"`
			CollectionName   string `json:"collectionName"`
			ArtworkURL100    string `json:"artworkUrl100"`
			ReleaseDate      string `json:"releaseDate"`
			PrimaryGenreName string `json:"primaryGenreName"`
			LongDescription  string `json:"longDescription"`
			ShortDescription string `json:"shortDescription"`
		} `json:"results"`
	}
	if json.NewDecoder(resp.Body).Decode(&payload) != nil {
		return nil
	}
	var out []SearchResult
	for _, r := range payload.Results {
		title := r.TrackName
		if title == "" {
			title = r.CollectionName
		}
		overview := r.LongDescription
		if overview == "" {
			overview = r.ShortDescription
		}
		poster := strings.ReplaceAll(r.ArtworkURL100, "100x100bb", "900x1350bb")
		backdrop := strings.ReplaceAll(r.ArtworkURL100, "100x100bb", "1600x900bb")
		year := 0
		if len(r.ReleaseDate) >= 4 {
			year, _ = strconv.Atoi(r.ReleaseDate[:4])
		}
		id := r.TrackID
		if id == 0 {
			id = r.CollectionID
		}
		out = append(out, SearchResult{
			Provider:    "Apple iTunes",
			ExternalID:  strconv.Itoa(id),
			Title:       title,
			Year:        year,
			MediaType:   "movie",
			Overview:    overview,
			PosterURL:   poster,
			BackdropURL: backdrop,
			Genres:      r.PrimaryGenreName,
		})
	}
	return out
}

func (c *Client) searchJikan(ctx context.Context, query string) []SearchResult {
	u := "https://api.jikan.moe/v4/anime?limit=4&q=" + url.QueryEscape(query)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	defer resp.Body.Close()

	var payload struct {
		Data []struct {
			MalID    int     `json:"mal_id"`
			Title    string  `json:"title"`
			Synopsis string  `json:"synopsis"`
			Score    float64 `json:"score"`
			Year     int     `json:"year"`
			Images   struct {
				JPG struct {
					LargeImageURL string `json:"large_image_url"`
				} `json:"jpg"`
			} `json:"images"`
			Genres []struct {
				Name string `json:"name"`
			} `json:"genres"`
		} `json:"data"`
	}
	if json.NewDecoder(resp.Body).Decode(&payload) != nil {
		return nil
	}
	var out []SearchResult
	for _, a := range payload.Data {
		var g []string
		for _, item := range a.Genres {
			g = append(g, item.Name)
		}
		out = append(out, SearchResult{
			Provider:    "Jikan (MAL)",
			ExternalID:  strconv.Itoa(a.MalID),
			Title:       a.Title,
			Year:        a.Year,
			MediaType:   "episode",
			Overview:    a.Synopsis,
			PosterURL:   a.Images.JPG.LargeImageURL,
			BackdropURL: a.Images.JPG.LargeImageURL,
			Genres:      strings.Join(g, " · "),
			Rating:      a.Score,
		})
	}
	return out
}

func (c *Client) searchWikipedia(ctx context.Context, query string) []SearchResult {
	u := "https://en.wikipedia.org/api/rest_v1/page/summary/" + url.PathEscape(strings.ReplaceAll(query, " ", "_"))
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("User-Agent", "KinoMediaServer/1.0")
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	defer resp.Body.Close()

	var payload struct {
		PageID    int    `json:"pageid"`
		Title     string `json:"title"`
		Extract   string `json:"extract"`
		Thumbnail struct {
			Source string `json:"source"`
		} `json:"thumbnail"`
	}
	if json.NewDecoder(resp.Body).Decode(&payload) != nil || payload.Title == "" {
		return nil
	}
	return []SearchResult{{
		Provider:    "Wikipedia",
		ExternalID:  strconv.Itoa(payload.PageID),
		Title:       payload.Title,
		MediaType:   "movie",
		Overview:    payload.Extract,
		PosterURL:   payload.Thumbnail.Source,
		BackdropURL: payload.Thumbnail.Source,
		Genres:      "Editorial",
	}}
}

func stripHTML(s string) string {
	var b strings.Builder
	inTag := false
	for _, r := range s {
		if r == '<' {
			inTag = true
			continue
		}
		if r == '>' {
			inTag = false
			continue
		}
		if !inTag {
			b.WriteRune(r)
		}
	}
	return strings.TrimSpace(b.String())
}
