package metadata

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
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

type TVMazeDiscoverItem struct {
	ID           string   `json:"id"`
	TVMazeID     int      `json:"tvmaze_id"`
	Title        string   `json:"title"`
	Overview     string   `json:"overview"`
	Year         int      `json:"year,omitempty"`
	Premiered    string   `json:"premiered,omitempty"`
	Rating       *float64 `json:"rating,omitempty"`
	Weight       int      `json:"weight"`
	Status       string   `json:"status"`
	Runtime      int      `json:"runtime"`
	Network      string   `json:"network"`
	Genres       string   `json:"genres"`
	PosterURL    string   `json:"poster_url"`
	BackdropURL  string   `json:"backdrop_url"`
	OfficialSite string   `json:"official_site,omitempty"`
}

type TVMazeHomeFeed struct {
	Source      string               `json:"source"`
	FetchedAt   int64                `json:"fetched_at"`
	Recent      []TVMazeDiscoverItem `json:"recent"`
	TopRated    []TVMazeDiscoverItem `json:"top_rated"`
	TopTrending []TVMazeDiscoverItem `json:"top_trending"`
}

type TVMazeEpisode struct {
	ID      int      `json:"id"`
	Name    string   `json:"name"`
	Season  int      `json:"season"`
	Number  int      `json:"number"`
	Airdate string   `json:"airdate"`
	Runtime int      `json:"runtime"`
	Rating  *float64 `json:"rating,omitempty"`
	Image   string   `json:"image"`
	Summary string   `json:"summary"`
}

type TVMazeCastMember struct {
	ID        int    `json:"id"`
	Name      string `json:"name"`
	Character string `json:"character"`
	Image     string `json:"image"`
}

type TVMazeShowDetails struct {
	Show     TVMazeDiscoverItem `json:"show"`
	Episodes []TVMazeEpisode    `json:"episodes"`
	Cast     []TVMazeCastMember `json:"cast"`
}

type tvMazeRawShow struct {
	ID             int      `json:"id"`
	URL            string   `json:"url"`
	Name           string   `json:"name"`
	Type           string   `json:"type"`
	Genres         []string `json:"genres"`
	Status         string   `json:"status"`
	Runtime        int      `json:"runtime"`
	AverageRuntime int      `json:"averageRuntime"`
	Premiered      string   `json:"premiered"`
	OfficialSite   string   `json:"officialSite"`
	Rating         struct {
		Average *float64 `json:"average"`
	} `json:"rating"`
	Weight  int `json:"weight"`
	Network *struct {
		Name string `json:"name"`
	} `json:"network"`
	WebChannel *struct {
		Name string `json:"name"`
	} `json:"webChannel"`
	Image *struct {
		Medium   string `json:"medium"`
		Original string `json:"original"`
	} `json:"image"`
	Summary string `json:"summary"`
}

var (
	tvMazeCacheMu     sync.RWMutex
	tvMazeHomeCache   *TVMazeHomeFeed
	tvMazeDetailCache = make(map[int]struct {
		fetchedAt int64
		payload   TVMazeShowDetails
	})
)

func mapTVMazeShow(s tvMazeRawShow) TVMazeDiscoverItem {
	summary := stripHTML(s.Summary)
	if summary == "" {
		summary = "Acclaimed series indexed live from TVmaze."
	}
	poster := ""
	if s.Image != nil {
		if s.Image.Original != "" {
			poster = s.Image.Original
		} else {
			poster = s.Image.Medium
		}
	}
	year := 0
	if len(s.Premiered) >= 4 {
		year, _ = strconv.Atoi(s.Premiered[:4])
	}
	runtime := s.AverageRuntime
	if runtime == 0 {
		runtime = s.Runtime
	}
	if runtime == 0 {
		runtime = 45
	}
	network := "TVmaze"
	if s.WebChannel != nil && s.WebChannel.Name != "" {
		network = s.WebChannel.Name
	} else if s.Network != nil && s.Network.Name != "" {
		network = s.Network.Name
	}
	genres := "Drama"
	if len(s.Genres) > 0 {
		limit := len(s.Genres)
		if limit > 3 {
			limit = 3
		}
		genres = strings.Join(s.Genres[:limit], " · ")
	}
	status := s.Status
	if status == "" {
		status = "Series"
	}
	site := s.OfficialSite
	if site == "" {
		site = s.URL
	}
	return TVMazeDiscoverItem{
		ID:           fmt.Sprintf("tvmaze-%d", s.ID),
		TVMazeID:     s.ID,
		Title:        s.Name,
		Overview:     summary,
		Year:         year,
		Premiered:    s.Premiered,
		Rating:       s.Rating.Average,
		Weight:       s.Weight,
		Status:       status,
		Runtime:      runtime,
		Network:      network,
		Genres:       genres,
		PosterURL:    poster,
		BackdropURL:  poster,
		OfficialSite: site,
	}
}

func (c *Client) FetchTVMazeHomeDiscovery(ctx context.Context) TVMazeHomeFeed {
	now := time.Now().UnixMilli()
	tvMazeCacheMu.RLock()
	if tvMazeHomeCache != nil && now-tvMazeHomeCache.FetchedAt < 15*60*1000 {
		cached := *tvMazeHomeCache
		tvMazeCacheMu.RUnlock()
		return cached
	}
	tvMazeCacheMu.RUnlock()

	pages := []int{0, 1, 180, 220, 260, 290, 310, 330, 355}
	var wg sync.WaitGroup
	var mu sync.Mutex
	byID := make(map[int]tvMazeRawShow)

	for _, page := range pages {
		wg.Add(1)
		go func(pg int) {
			defer wg.Done()
			reqCtx, cancel := context.WithTimeout(ctx, 7*time.Second)
			defer cancel()
			req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, fmt.Sprintf("https://api.tvmaze.com/shows?page=%d", pg), nil)
			if err != nil {
				return
			}
			resp, err := c.http.Do(req)
			if err != nil {
				return
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return
			}
			var shows []tvMazeRawShow
			if json.NewDecoder(resp.Body).Decode(&shows) != nil {
				return
			}
			mu.Lock()
			for _, s := range shows {
				if s.ID > 0 && s.Image != nil && s.Image.Original != "" && s.Type == "Scripted" {
					byID[s.ID] = s
				}
			}
			mu.Unlock()
		}(page)
	}
	wg.Wait()

	if len(byID) == 0 {
		tvMazeCacheMu.RLock()
		if tvMazeHomeCache != nil {
			cached := *tvMazeHomeCache
			tvMazeCacheMu.RUnlock()
			return cached
		}
		tvMazeCacheMu.RUnlock()
		return TVMazeHomeFeed{
			Source:      "tvmaze",
			FetchedAt:   now,
			Recent:      []TVMazeDiscoverItem{},
			TopRated:    []TVMazeDiscoverItem{},
			TopTrending: []TVMazeDiscoverItem{},
		}
	}

	all := make([]tvMazeRawShow, 0, len(byID))
	for _, s := range byID {
		all = append(all, s)
	}

	ratingOf := func(s tvMazeRawShow, def float64) float64 {
		if s.Rating.Average != nil {
			return *s.Rating.Average
		}
		return def
	}

	var recentRaw []tvMazeRawShow
	for _, s := range all {
		if s.Premiered >= "2024-01-01" && s.Weight >= 82 {
			recentRaw = append(recentRaw, s)
		}
	}
	sort.Slice(recentRaw, func(i, j int) bool {
		si := ratingOf(recentRaw[i], 6.8)*10 + float64(recentRaw[i].Weight)
		sj := ratingOf(recentRaw[j], 6.8)*10 + float64(recentRaw[j].Weight)
		return si > sj
	})
	if len(recentRaw) > 14 {
		recentRaw = recentRaw[:14]
	}

	var topRatedRaw []tvMazeRawShow
	for _, s := range all {
		if ratingOf(s, 0) >= 8.2 && s.Weight >= 85 {
			topRatedRaw = append(topRatedRaw, s)
		}
	}
	sort.Slice(topRatedRaw, func(i, j int) bool {
		return ratingOf(topRatedRaw[i], 0) > ratingOf(topRatedRaw[j], 0)
	})
	if len(topRatedRaw) > 14 {
		topRatedRaw = topRatedRaw[:14]
	}

	var trendingRaw []tvMazeRawShow
	for _, s := range all {
		if s.Weight >= 94 && ratingOf(s, 0) >= 7.5 {
			trendingRaw = append(trendingRaw, s)
		}
	}
	sort.Slice(trendingRaw, func(i, j int) bool {
		bi := 0.0
		if trendingRaw[i].Premiered >= "2020-01-01" || trendingRaw[i].Status == "Running" {
			bi = 14
		}
		bj := 0.0
		if trendingRaw[j].Premiered >= "2020-01-01" || trendingRaw[j].Status == "Running" {
			bj = 14
		}
		si := float64(trendingRaw[i].Weight) + ratingOf(trendingRaw[i], 0)*6 + bi
		sj := float64(trendingRaw[j].Weight) + ratingOf(trendingRaw[j], 0)*6 + bj
		return si > sj
	})
	if len(trendingRaw) > 10 {
		trendingRaw = trendingRaw[:10]
	}

	feed := TVMazeHomeFeed{
		Source:      "tvmaze",
		FetchedAt:   now,
		Recent:      make([]TVMazeDiscoverItem, 0, len(recentRaw)),
		TopRated:    make([]TVMazeDiscoverItem, 0, len(topRatedRaw)),
		TopTrending: make([]TVMazeDiscoverItem, 0, len(trendingRaw)),
	}
	for _, s := range recentRaw {
		feed.Recent = append(feed.Recent, mapTVMazeShow(s))
	}
	for _, s := range topRatedRaw {
		feed.TopRated = append(feed.TopRated, mapTVMazeShow(s))
	}
	for _, s := range trendingRaw {
		feed.TopTrending = append(feed.TopTrending, mapTVMazeShow(s))
	}

	tvMazeCacheMu.Lock()
	tvMazeHomeCache = &feed
	tvMazeCacheMu.Unlock()
	return feed
}

func (c *Client) FetchTVMazeShowDetails(ctx context.Context, showID int) (*TVMazeShowDetails, error) {
	if showID <= 0 {
		return nil, errors.New("invalid show id")
	}
	now := time.Now().UnixMilli()
	tvMazeCacheMu.RLock()
	if cached, ok := tvMazeDetailCache[showID]; ok && now-cached.fetchedAt < 30*60*1000 {
		p := cached.payload
		tvMazeCacheMu.RUnlock()
		return &p, nil
	}
	tvMazeCacheMu.RUnlock()

	reqCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, fmt.Sprintf("https://api.tvmaze.com/shows/%d?embed[]=episodes&embed[]=cast", showID), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("tvmaze returned %d", resp.StatusCode)
	}

	var raw struct {
		tvMazeRawShow
		Embedded struct {
			Episodes []struct {
				ID      int    `json:"id"`
				Name    string `json:"name"`
				Season  int    `json:"season"`
				Number  int    `json:"number"`
				Airdate string `json:"airdate"`
				Runtime int    `json:"runtime"`
				Rating  struct {
					Average *float64 `json:"average"`
				} `json:"rating"`
				Image *struct {
					Medium   string `json:"medium"`
					Original string `json:"original"`
				} `json:"image"`
				Summary string `json:"summary"`
			} `json:"episodes"`
			Cast []struct {
				Person *struct {
					ID    int    `json:"id"`
					Name  string `json:"name"`
					Image *struct {
						Medium string `json:"medium"`
					} `json:"image"`
				} `json:"person"`
				Character *struct {
					Name string `json:"name"`
				} `json:"character"`
			} `json:"cast"`
		} `json:"_embedded"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}

	details := TVMazeShowDetails{
		Show:     mapTVMazeShow(raw.tvMazeRawShow),
		Episodes: make([]TVMazeEpisode, 0, len(raw.Embedded.Episodes)),
		Cast:     make([]TVMazeCastMember, 0, 10),
	}
	for _, ep := range raw.Embedded.Episodes {
		img := ""
		if ep.Image != nil {
			if ep.Image.Original != "" {
				img = ep.Image.Original
			} else {
				img = ep.Image.Medium
			}
		}
		rt := ep.Runtime
		if rt == 0 {
			rt = details.Show.Runtime
		}
		details.Episodes = append(details.Episodes, TVMazeEpisode{
			ID:      ep.ID,
			Name:    ep.Name,
			Season:  ep.Season,
			Number:  ep.Number,
			Airdate: ep.Airdate,
			Runtime: rt,
			Rating:  ep.Rating.Average,
			Image:   img,
			Summary: stripHTML(ep.Summary),
		})
	}
	for i, cItem := range raw.Embedded.Cast {
		if i >= 10 {
			break
		}
		var pid int
		var pname, pimg, charName string
		if cItem.Person != nil {
			pid = cItem.Person.ID
			pname = cItem.Person.Name
			if cItem.Person.Image != nil {
				pimg = cItem.Person.Image.Medium
			}
		}
		if cItem.Character != nil {
			charName = cItem.Character.Name
		}
		details.Cast = append(details.Cast, TVMazeCastMember{
			ID:        pid,
			Name:      pname,
			Character: charName,
			Image:     pimg,
		})
	}

	tvMazeCacheMu.Lock()
	tvMazeDetailCache[showID] = struct {
		fetchedAt int64
		payload   TVMazeShowDetails
	}{fetchedAt: now, payload: details}
	tvMazeCacheMu.Unlock()
	return &details, nil
}

